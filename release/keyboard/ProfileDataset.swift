import Foundation

struct GeneratedProfile {
    let familyName: String
    let givenName: String
    let postalCode: String
    let prefecture: String
    let city: String
    let town: String
    var fullJapaneseName: String { familyName + " " + givenName }
    var townAddress: String { prefecture + city + town }
    var completeAddress: String { "〒" + postalCode + " " + townAddress }
}

struct ProfileDataset {
    private struct AddressIndex: Decodable {
        struct Item: Decodable {
            let path: String
            let prefecture: String
            let count: Int
        }

        let files: [Item]
    }

    private struct AddressFile: Decodable {
        let prefecture: String
        let rows: [[String]]
    }

    private enum DatasetFailure: Error { case invalid }
    private let directory: URL
    private let families: [String]
    private let givenNames: [String]
    private let files: [AddressIndex.Item]

    init(directory: URL) throws {
        self.directory = directory
        let decoder = JSONDecoder()
        let names = try decoder.decode([String: [[String]]].self,
                                       from: Data(contentsOf: directory.appendingPathComponent("names.json")))
        families = names["family", default: []].compactMap(\.first).filter { !$0.isEmpty }
        // One flat pool, so every entry is equally likely however small its group is.
        givenNames = ["male", "female", "neutral"].flatMap { group in
            names[group, default: []].compactMap(\.first).filter { !$0.isEmpty }
        }
        files = try decoder.decode(AddressIndex.self,
                                   from: Data(contentsOf: directory.appendingPathComponent("index.json"))).files
        guard !families.isEmpty, !givenNames.isEmpty, !files.isEmpty,
              files.allSatisfy({ $0.path.range(of: "^data/addresses-[0-9]{2}\\.json$", options: .regularExpression) != nil
                      && !$0.prefecture.isEmpty && (1 ... 1_000_000).contains($0.count) }) else { throw DatasetFailure.invalid }
    }

    private func addressFile(at index: Int) throws -> AddressFile {
        guard files.indices.contains(index) else { throw DatasetFailure.invalid }
        let file = try JSONDecoder().decode(AddressFile.self,
                                            from: Data(contentsOf: directory.appendingPathComponent(files[index].path)))
        guard file.prefecture == files[index].prefecture, file.rows.count == files[index].count else { throw DatasetFailure.invalid }
        return file
    }

    private func profile(row: [String], prefecture: String,
                         familyName: String, givenName: String) throws -> GeneratedProfile
    {
        guard row.count == 3, row[0].utf8.count == 7, row[0].utf8.allSatisfy({ (48 ... 57).contains($0) }),
              !row[1].isEmpty, !row[2].isEmpty else { throw DatasetFailure.invalid }
        let postalCode = String(row[0].prefix(3)) + "-" + String(row[0].suffix(4))
        return GeneratedProfile(familyName: familyName, givenName: givenName, postalCode: postalCode,
                                prefecture: prefecture, city: row[1], town: row[2])
    }

    /// Maps a draw over all rows to its shard, so each prefecture weighs as much as it holds (as in the extension).
    private func locate(_ offset: Int) -> (prefecture: Int, row: Int)? {
        guard offset >= 0 else { return nil }
        var remaining = offset
        for (index, file) in files.enumerated() {
            if remaining < file.count { return (index, remaining) }
            remaining -= file.count
        }
        return nil
    }

    /// `random` returns a value in `0..<bound`; the checks replace it to observe the weighting.
    func generate(prefectureIndex: Int? = nil, rowIndex: Int? = nil,
                  random: (Int) -> Int = { Int.random(in: 0 ..< $0) }) throws -> GeneratedProfile
    {
        let drawn = prefectureIndex == nil ? locate(random(files.reduce(0) { $0 + $1.count })) : nil
        guard let prefecture = prefectureIndex ?? drawn?.prefecture else { throw DatasetFailure.invalid }
        let file = try addressFile(at: prefecture)
        let chosenRow = rowIndex ?? drawn?.row ?? random(file.rows.count)
        let family = random(families.count)
        let given = random(givenNames.count)
        guard file.rows.indices.contains(chosenRow), families.indices.contains(family),
              givenNames.indices.contains(given) else { throw DatasetFailure.invalid }
        return try profile(row: file.rows[chosenRow], prefecture: file.prefecture,
                           familyName: families[family], givenName: givenNames[given])
    }

    func containsName(_ value: String) -> Bool {
        let parts = value.split(separator: " ", omittingEmptySubsequences: false)
        return parts.count == 2 && families.contains(String(parts[0]))
            && givenNames.contains(String(parts[1]))
    }

    func containsAddress(_ value: String) -> Bool {
        guard value.hasPrefix("〒"), let separator = value.firstIndex(of: " ") else { return false }
        let town = String(value[value.index(after: separator)...])
        guard let index = files.firstIndex(where: { town.hasPrefix($0.prefecture) }),
              let file = try? addressFile(at: index) else { return false }
        return file.rows.contains { row in
            (try? profile(row: row, prefecture: file.prefecture,
                          familyName: "", givenName: "").completeAddress) == value
        }
    }
}
