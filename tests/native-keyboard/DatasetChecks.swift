import Foundation

/// Malformed address shards fail closed, and the same dataset works again once a valid shard is back.
func runDatasetChecks() {
    let directory = isolated()
    let shard = directory.appendingPathComponent("data/addresses-13.json")
    func write(_ object: Any, to url: URL) { try! JSONSerialization.data(withJSONObject: object).write(to: url) }
    func writeShard(_ rows: Any, prefecture: String = "東京都") { write(["prefecture": prefecture, "rows": rows], to: shard) }
    try! manager.createDirectory(at: directory.appendingPathComponent("data"), withIntermediateDirectories: false)
    write(["family": [["山田"]], "male": [["太郎"]], "female": [], "neutral": []], to: directory.appendingPathComponent("names.json"))
    func writeIndex(count: Int) {
        write(["files": [["path": "data/addresses-13.json", "prefecture": "東京都", "count": count]]],
              to: directory.appendingPathComponent("index.json"))
    }
    writeIndex(count: 1)

    let valid = ["1000001", "千代田区", "千代田"]
    let address = "〒100-0001 東京都千代田区千代田"
    writeShard([valid])
    let dataset = try! ProfileDataset(directory: directory)
    func requireValid(_ label: String) {
        let profile = try? dataset.generate(prefectureIndex: 0, rowIndex: 0)
        require(profile?.completeAddress == address && profile?.postalCode == "100-0001" && profile?.fullJapaneseName == "山田 太郎", label)
        require(profile?.familyName == "山田" && profile?.givenName == "太郎", label + " name parts")
        require(profile?.prefecture == "東京都" && profile?.city == "千代田区" && profile?.town == "千代田", label + " address parts")
        require(profile?.townAddress == "東京都千代田区千代田", label + " joined address")
        require(dataset.containsAddress(address), label + " lookup")
    }
    requireValid("Baseline row")

    func requireRefused(_ label: String) {
        require((try? dataset.generate(prefectureIndex: 0, rowIndex: 0)) == nil, label + " with explicit indices")
        require((try? dataset.generate()) == nil, label + " with random indices")
        require(!dataset.containsAddress(address), label + " lookup")
        writeShard([valid])
        requireValid("Recovery after " + label)
    }
    writeShard([valid], prefecture: "大阪府"); requireRefused("mismatched prefecture")
    writeShard([[String]]()); requireRefused("empty rows")
    writeShard([valid, valid]); requireRefused("row count differing from the index")
    try! Data("{".utf8).write(to: shard); requireRefused("truncated shard")
    let rows: [(String, [String])] = [
        ("no columns", []), ("two columns", ["1000001", "千代田区"]), ("four columns", valid + ["1"]),
        ("full-width postal code", ["１０００００１", "千代田区", "千代田"]),
        ("full-width digit in seven bytes", ["1０001", "千代田区", "千代田"]),
        ("short postal code", ["100001", "千代田区", "千代田"]), ("hyphenated postal code", ["100-001", "千代田区", "千代田"]),
        ("empty municipality", ["1000001", "", "千代田"]), ("empty town", ["1000001", "千代田区", ""]),
    ]
    require("1０001".utf8.count == 7, "The digit check must be reached, not the length check")
    for (label, row) in rows { writeShard([row]); requireRefused(label) }

    for (prefecture, row) in [(-1, 0), (1, 0), (0, -1), (0, 1), (Int.max, 0), (0, Int.min)] {
        require((try? dataset.generate(prefectureIndex: prefecture, rowIndex: row)) == nil, "Index \(prefecture)/\(row) refused")
    }
    requireValid("Recovery after invalid indices")

    // one bad row does not make its neighbour unusable
    writeIndex(count: 2)
    let pair = try! ProfileDataset(directory: directory)
    writeShard([["1000001", "千代田区"], valid])
    require((try? pair.generate(prefectureIndex: 0, rowIndex: 0)) == nil, "Bad row refused")
    require((try? pair.generate(prefectureIndex: 0, rowIndex: 1))?.completeAddress == address, "Good neighbour still generates")

    for count in [0, -1, Int.max] {
        writeIndex(count: count)
        require((try? ProfileDataset(directory: directory)) == nil, "Shard count \(count) refused")
    }

    runWeightingChecks()
}

/// Every address row and every given-name entry is one equally likely draw.
private func runWeightingChecks() {
    let directory = isolated()
    func write(_ object: Any, _ path: String) {
        try! JSONSerialization.data(withJSONObject: object).write(to: directory.appendingPathComponent(path))
    }
    try! manager.createDirectory(at: directory.appendingPathComponent("data"), withIntermediateDirectories: false)
    let given = ["m1", "m2", "m3", "f1", "f2", "n1"]
    write(["family": [["姓"]], "male": given[0 ..< 3].map { [$0] }, "female": given[3 ..< 5].map { [$0] },
           "neutral": [[given[5]]]], "names.json")
    let shards = [(path: "data/addresses-01.json", prefecture: "A県", rows: 1),
                  (path: "data/addresses-02.json", prefecture: "B県", rows: 3)]
    write(["files": shards.map { ["path": $0.path, "prefecture": $0.prefecture, "count": $0.rows] }], "index.json")
    for shard in shards {
        write(["prefecture": shard.prefecture, "rows": (0 ..< shard.rows).map { ["100000\($0)", "市", "町\($0)"] }], shard.path)
    }
    let dataset = try! ProfileDataset(directory: directory)

    func generate(address: Int, givenName: Int) -> (profile: GeneratedProfile?, bounds: [Int]) {
        var values = [address, 0, givenName]
        var bounds: [Int] = []
        let profile = try? dataset.generate(random: { bound in
            bounds.append(bound)
            return values.isEmpty ? 0 : values.removeFirst()
        })
        return (profile, bounds)
    }

    let towns = (0 ..< 4).map { generate(address: $0, givenName: 0).profile?.townAddress ?? "" }
    require(towns == ["A県市町0", "B県市町0", "B県市町1", "B県市町2"], "Prefectures are weighted by row count: \(towns)")
    require(generate(address: 0, givenName: 0).bounds == [4, 1, 6], "Draws span all rows, families and given names")
    let names = (0 ..< 6).map { generate(address: 0, givenName: $0).profile?.fullJapaneseName ?? "" }
    require(names == given.map { "姓 " + $0 }, "Each given name is exactly one draw: \(names)")
    for (address, givenName) in [(-1, 0), (4, 0), (0, -1), (0, 6)] {
        require(generate(address: address, givenName: givenName).profile == nil, "Draw \(address)/\(givenName) refused")
    }
}
