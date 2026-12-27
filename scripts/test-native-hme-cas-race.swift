import Foundation

func require(_ condition: @autoclosure () throws -> Bool, _ message: String) {
    do { if try condition() { return } } catch {}
    FileHandle.standardError.write(Data((message + "\n").utf8)); exit(1)
}

/// Holds every read open, so without the store lock all racers would see the same revision and all would win.
struct SlowReadIO: HmeFileIO {
    func read(_ url: URL) throws -> Data? {
        let data = try HmeSystemIO().read(url)
        usleep(20000)
        return data
    }

    func write(_ data: Data, to url: URL) throws { try HmeSystemIO().write(data, to: url) }
}

// Child: --child <operation> <store> <barrier> <index> <revision> <value>
if CommandLine.arguments.count == 8 && CommandLine.arguments[1] == "--child" {
    let args = Array(CommandLine.arguments.dropFirst(2))
    let store = NativeHmeStore(directory: URL(fileURLWithPath: args[1], isDirectory: true), io: SlowReadIO())
    let barrier = URL(fileURLWithPath: args[2], isDirectory: true)
    require(FileManager.default.createFile(atPath: barrier.appendingPathComponent("ready-" + args[3]).path, contents: nil), "Child cannot report ready")
    let deadline = Date().addingTimeInterval(8)
    while !FileManager.default.fileExists(atPath: barrier.appendingPathComponent("go").path) {
        require(Date() < deadline, "Child never received the start signal")
        usleep(1000)
    }
    var result = "usage"
    var contended = 0
    while true {
        do {
            switch args[0] {
                case "replace":
                    let catalog = try store.replaceSelectedAddress(args[5], expectedRevision: args[4])
                    result = "ok \(catalog.revision) \(catalog.selectedAddress ?? "-")"
                case "append":
                    let catalog = try store.appendAndSelect(args[5], expectedRevision: args[4])
                    result = "ok \(catalog.revision) \(catalog.selectedAddress ?? "-")"
                case "exclude":
                    let rules = try store.addExcludedOrigin(args[5], expectedRevision: args[4])
                    result = "ok \(rules.revision) \(rules.excludedOrigins.joined(separator: ","))"
                case "enable":
                    let preferences = try store.setEnabled(args[5] == "true", expectedRevision: args[4])
                    result = "ok \(preferences.revision) \(preferences.enabled)"
                default: break
            }
        } catch let error as HmeError {
            result = error.code
        } catch { result = "other" }
        // Only lock contention is retried; a lost CAS race must surface as settings-changed.
        guard ["catalog-unavailable", "settings-unavailable", "site-rules-unavailable"].contains(result), contended < 300 else { break }
        contended += 1
        usleep(5000)
    }
    print(result)
    exit(0)
}

let manager = FileManager.default
/// The Node harness owns this directory, so fixtures are removed even after exit(1), a crash or a timeout.
let fixtureBase = ProcessInfo.processInfo.environment["IFAKERX_TEST_FIXTURE_ROOT"]
    .map { URL(fileURLWithPath: $0, isDirectory: true) } ?? manager.temporaryDirectory
let root = fixtureBase.appendingPathComponent("ifakerx-hme-cas-race-" + UUID().uuidString)
func makeDirectory(_ name: String) throws -> URL {
    let directory = root.appendingPathComponent(name)
    try manager.createDirectory(at: directory, withIntermediateDirectories: true)
    return directory
}

/// Starts one process per value, releases them together and returns what each one printed.
func race(_ operation: String, in directory: URL, revision: String, values: [String]) throws -> [String] {
    let barrier = try makeDirectory("barrier-" + operation)
    let children = try values.enumerated().map { index, value -> (Process, Pipe) in
        let child = Process(), output = Pipe()
        child.executableURL = URL(fileURLWithPath: Bundle.main.executablePath!)
        child.arguments = ["--child", operation, directory.path, barrier.path, String(index), revision, value]
        child.standardOutput = output
        try child.run()
        return (child, output)
    }
    defer { for (child, _) in children where child.isRunning { child.terminate() } }
    let deadline = Date().addingTimeInterval(6)
    while try manager.contentsOfDirectory(atPath: barrier.path).filter({ $0.hasPrefix("ready-") }).count < values.count {
        if Date() >= deadline { for (child, _) in children { child.terminate() } }
        require(Date() < deadline, operation + " children never became ready")
        usleep(1000)
    }
    require(manager.createFile(atPath: barrier.appendingPathComponent("go").path, contents: nil), "Cannot send the start signal")
    return children.map { child, output in
        let data = output.fileHandleForReading.readDataToEndOfFile()
        child.waitUntilExit()
        require(child.terminationStatus == 0, operation + " child failed")
        return String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

/// Exactly one racer wins and every other one is told that the revision moved.
func winner(of results: [String], _ operation: String) -> (index: Int, revision: String, value: String) {
    let summary = operation + ": " + results.joined(separator: " | ")
    let winners = results.enumerated().filter { $0.element.hasPrefix("ok ") }
    require(winners.count == 1, "Exactly one winner expected, " + summary)
    require(results.filter { $0 == "settings-changed" }.count == results.count - 1, "Every loser must report settings-changed, " + summary)
    let parts = winners[0].element.split(separator: " ").map(String.init)
    require(parts.count == 3, "Malformed winner, " + summary)
    return (winners[0].offset, parts[1], parts[2])
}

func document(_ directory: URL, _ name: String) throws -> [String: Any]? {
    try JSONSerialization.jsonObject(with: Data(contentsOf: directory.appendingPathComponent(name))) as? [String: Any]
}

func requireClean(_ directory: URL, _ expected: [String]) throws {
    let names = try manager.contentsOfDirectory(atPath: directory.path).sorted()
    require(!names.contains { $0.hasPrefix(".hme-") || $0.hasPrefix(".tmp-") }, "Temporary files remain: \(names)")
    require(names == expected.sorted(), "Unexpected store contents: \(names)")
}

let racers = 6
let storeFiles = ["hme-catalog.lock", "hme-catalog.v1.json", "hme-settings.lock", "hme-settings.v1.json"]

do {
    let directory = try makeDirectory("replace")
    let store = NativeHmeStore(directory: directory)
    _ = try store.setEnabled(true, expectedRevision: store.readPreferences().revision)
    let seeded = try store.addAndSelect("seed@icloud.com")
    let preferences = try store.readPreferences()
    let addresses = (1 ... racers).map { "racer-\($0)@icloud.com" }
    let won = try winner(of: race("replace", in: directory, revision: seeded.revision, values: addresses), "replace")
    require(won.value == addresses[won.index], "The winner must have stored its own address")
    let catalog = try store.readCatalog()
    require(catalog.revision == won.revision && catalog.revision != seeded.revision, "Catalog must hold the winner's revision")
    require(catalog.entries.count == 1 && catalog.selectedAddress == won.value, "Catalog must hold only the winner's address")
    let raw = try document(directory, "hme-catalog.v1.json")
    let entries = raw?["entries"] as? [[String: String]]
    require(raw?["revision"] as? String == won.revision && entries?.map { $0["address"] } == [won.value], "Catalog file must be the winner's valid JSON")
    require(try store.readPreferences() == preferences, "A catalog race must not change preferences")
    try requireClean(directory, storeFiles)
}

do {
    let directory = try makeDirectory("enable")
    let store = NativeHmeStore(directory: directory)
    let seeded = try store.setEnabled(true, expectedRevision: store.readPreferences().revision)
    let catalog = try store.addAndSelect("seed@icloud.com")
    let values = (0 ..< racers).map { $0 % 2 == 0 ? "false" : "true" }
    let won = try winner(of: race("enable", in: directory, revision: seeded.revision, values: values), "enable")
    require(won.value == values[won.index], "The winner must have stored its own value")
    let preferences = try store.readPreferences()
    require(preferences.revision == won.revision && preferences.revision != seeded.revision, "Preferences must hold the winner's revision")
    require(String(preferences.enabled) == won.value, "Preferences must hold the winner's value")
    require(try document(directory, "hme-settings.v1.json")?["revision"] as? String == won.revision, "Preferences file must be the winner's valid JSON")
    require(try store.readCatalog() == catalog, "A preferences race must not change the catalog")
    try requireClean(directory, storeFiles)
}

do {
    let directory = try makeDirectory("append")
    let store = NativeHmeStore(directory: directory)
    _ = try store.readPreferences()
    let seeded = try store.addAndSelect("seed@icloud.com")
    let addresses = (1 ... racers).map { "racer-\($0)@icloud.com" }
    let won = try winner(of: race("append", in: directory, revision: seeded.revision, values: addresses), "append")
    let catalog = try store.readCatalog()
    require(catalog.revision == won.revision && catalog.entries.map(\.address) == ["seed@icloud.com", addresses[won.index]], "Only the winner is appended beside the seed")
    require(catalog.selectedAddress == addresses[won.index], "The winner is selected")
    try requireClean(directory, storeFiles)
}

do {
    let directory = try makeDirectory("exclude")
    let store = NativeHmeStore(directory: directory)
    let seeded = try store.readSiteRules()
    let origins = (1 ... racers).map { "https://racer-\($0).example.org" }
    let won = try winner(of: race("exclude", in: directory, revision: seeded.revision, values: origins), "exclude")
    let rules = try store.readSiteRules()
    require(won.value == origins[won.index] && rules.revision == won.revision && rules.excludedOrigins == [won.value], "Site rules must hold only the winner's site")
    try requireClean(directory, ["hme-site-rules.lock", "hme-site-rules.v1.json"])
}

try manager.removeItem(at: root)
print("Native HME CAS race checks passed")
