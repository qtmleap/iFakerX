import Darwin
import Foundation

func require(_ condition: @autoclosure () throws -> Bool, _ message: String) {
    do { if try condition() { return } } catch {}
    FileHandle.standardError.write(Data((message + "\n").utf8)); exit(1)
}

let manager = FileManager.default
func makeDirectory() -> URL {
    let root = ProcessInfo.processInfo.environment["KEYBOARD_TEST_ROOT"].map { URL(fileURLWithPath: $0) } ?? manager.temporaryDirectory
    let url = root.appendingPathComponent("ifakerx-kb-" + UUID().uuidString)
    try! manager.createDirectory(at: url, withIntermediateDirectories: true)
    return url
}

var cleanup: [URL] = []
func isolated() -> URL { let url = makeDirectory(); cleanup.append(url); return url }

struct FileState: Equatable { let data: Data; let inode: UInt64; let mtime: Int; let mtimeNanos: Int; let size: Int64 }
func snapshot(_ directory: URL) -> [String: FileState] {
    var result: [String: FileState] = [:]
    for name in try! manager.contentsOfDirectory(atPath: directory.path).sorted() {
        let path = directory.appendingPathComponent(name).path
        var info = stat()
        guard lstat(path, &info) == 0 else { continue }
        let data = (info.st_mode & S_IFMT == S_IFREG) ? (manager.contents(atPath: path) ?? Data()) : Data()
        result[name] = FileState(data: data, inode: UInt64(info.st_ino), mtime: Int(info.st_mtimespec.tv_sec),
                                 mtimeNanos: Int(info.st_mtimespec.tv_nsec), size: Int64(info.st_size))
    }
    return result
}

func untouched(_ directory: URL, _ body: () -> Void) {
    let before = snapshot(directory)
    body()
    require(snapshot(directory) == before, "Reader changed bytes, inode, mtime or directory entries")
}

func seeded(_ addresses: [String] = ["first.alias@icloud.com"], enabled: Bool = true) -> (URL, NativeHmeStore) {
    let directory = isolated()
    let writer = NativeHmeStore(directory: directory)
    let preferences = try! writer.readPreferences()
    for address in addresses { _ = try! writer.addAndSelect(address) }
    if enabled { _ = try! writer.setEnabled(true, expectedRevision: preferences.revision) }
    return (directory, writer)
}

func reader(_ directory: URL) -> ReadOnlyAliasStore { ReadOnlyAliasStore(directory: directory) }

let dataDirectory = URL(fileURLWithPath: ProcessInfo.processInfo.environment["KEYBOARD_DATA_DIR"] ?? "")
let dataset = try ProfileDataset(directory: dataDirectory)
for _ in 0 ..< 200 {
    let profile = try dataset.generate()
    require(dataset.containsName(profile.fullJapaneseName), "Generated name must be canonical")
    require(dataset.containsAddress(profile.completeAddress), "Generated address must be a canonical coherent tuple")
    require(profile.postalCode.range(of: "^[0-9]{3}-[0-9]{4}$", options: .regularExpression) != nil, "Postal format")
    require(profile.completeAddress == "〒" + profile.postalCode + " " + profile.townAddress, "Complete address layout")
}

let hokkaido = try dataset.generate(prefectureIndex: 0, rowIndex: 0)
require(hokkaido.postalCode == "064-0941" && hokkaido.townAddress == "北海道札幌市中央区旭ケ丘", "Row tuple is kept together")
require(!dataset.containsAddress("〒064-0941 東京都札幌市中央区旭ケ丘"), "Mixed prefecture and postal tuple rejected")
require(!dataset.containsAddress("〒100-0001 北海道札幌市中央区旭ケ丘"), "Mixed postal tuple rejected")
require(!dataset.containsName("山田 太郎 次郎") && !dataset.containsName("zzzz qqqq"), "Foreign names rejected")
let missingData = isolated()
require((try? ProfileDataset(directory: missingData)) == nil, "Missing dataset fails closed")
let brokenData = isolated()
for name in ["index.json", "names.json"] { try manager.copyItem(at: dataDirectory.appendingPathComponent(name), to: brokenData.appendingPathComponent(name)) }
require((try? ProfileDataset(directory: brokenData))?.containsAddress(hokkaido.completeAddress) != true, "Missing shard cannot validate")
let traversal = isolated()
try manager.copyItem(at: dataDirectory.appendingPathComponent("names.json"), to: traversal.appendingPathComponent("names.json"))
try Data(#"{"files":[{"path":"../x.json","prefecture":"A","count":1}]}"#.utf8).write(to: traversal.appendingPathComponent("index.json"))
require((try? ProfileDataset(directory: traversal)) == nil, "Unsafe shard path rejected")

let (directory, writer) = seeded()
let live = reader(directory)
var shown: AliasSelection?
untouched(directory) { shown = live.readSelection() }
require(shown?.address == "first.alias@icloud.com", "Reader sees the writer's selected alias")
let catalog = try writer.readCatalog()
let preferences = try writer.readPreferences()
require(shown?.identifier == catalog.selectedId && shown?.catalogRevision == catalog.revision
    && shown?.preferencesRevision == preferences.revision, "Reader mirrors the on-disk schema and revisions")
untouched(directory) { require(live.confirmedAddress(for: shown!) == "first.alias@icloud.com", "Unchanged selection confirms") }

let second = try writer.addAndSelect("second.alias@icloud.com")
untouched(directory) {
    require(live.confirmedAddress(for: shown!) == nil, "Catalog revision change blocks insertion")
    require(live.readSelection()?.address == "second.alias@icloud.com", "Reload picks up the new selection")
}

_ = try writer.select(second.entries[0].id)
let reselected = live.readSelection()!
require(reselected.address == "first.alias@icloud.com", "Reselect")
let before = live.readSelection()!
var current = try writer.readPreferences()
current = try writer.setEnabled(false, expectedRevision: current.revision)
untouched(directory) { require(live.readSelection() == nil && live.confirmedAddress(for: before) == nil, "OFF fails closed") }
_ = try writer.setEnabled(true, expectedRevision: current.revision)
require(live.readSelection()?.address == before.address, "ON again reads")
require(live.confirmedAddress(for: before) == nil, "Settings revision change after OFF/ON is stale")
let afterRemove = live.readSelection()!
_ = try writer.remove(afterRemove.identifier)
untouched(directory) { require(live.readSelection() == nil && live.confirmedAddress(for: afterRemove) == nil, "No selection") }

let defaults = isolated()
let defaultsWriter = NativeHmeStore(directory: defaults)
_ = try defaultsWriter.readPreferences(); _ = try defaultsWriter.readCatalog()
untouched(defaults) { require(reader(defaults).readSelection() == nil, "Default OFF/empty fails closed") }

let empty = isolated()
untouched(empty) { require(reader(empty).readSelection() == nil, "Missing files") }
require(try manager.contentsOfDirectory(atPath: empty.path).isEmpty, "Reader created files")
require(ReadOnlyAliasStore(directory: nil).readSelection() == nil, "Nil container")

func corrupt(_ file: String, _ bytes: Data, _ label: String) {
    let (directory, _) = seeded()
    try! bytes.write(to: directory.appendingPathComponent(file))
    untouched(directory) { require(reader(directory).readSelection() == nil, label) }
}

for file in ["hme-catalog.v1.json", "hme-settings.v1.json"] {
    corrupt(file, Data("{".utf8), file + " truncated")
    corrupt(file, Data("[]".utf8), file + " wrong top level")
    corrupt(file, Data(), file + " empty")
    corrupt(file, Data(repeating: 0x20, count: 131073), file + " oversized")
}

let goodRevision = UUID().uuidString.lowercased()
let goodID = UUID().uuidString.lowercased()
func catalogJSON(_ extra: String = "", address: String = "a@icloud.com", id: String = goodID, selected: String? = goodID, schema: String = "1") -> Data {
    let sel = selected.map { "\"" + $0 + "\"" } ?? "null"
    return Data("{\"schemaVersion\":\(schema),\"revision\":\"\(goodRevision)\",\"entries\":[{\"id\":\"\(id)\",\"address\":\"\(address)\"}],\"selectedId\":\(sel)\(extra)}".utf8)
}

let (controlDirectory, _) = seeded(enabled: true)
try catalogJSON().write(to: controlDirectory.appendingPathComponent("hme-catalog.v1.json"))
require(reader(controlDirectory).readSelection()?.address == "a@icloud.com", "Hand-written valid catalog reads")
corrupt("hme-catalog.v1.json", catalogJSON(",\"extra\":1"), "extra catalog key")
corrupt("hme-catalog.v1.json", catalogJSON(address: "A@icloud.com"), "uppercase address")
corrupt("hme-catalog.v1.json", catalogJSON(address: "a@example.com"), "foreign domain")
corrupt("hme-catalog.v1.json", catalogJSON(selected: nil), "no selection")
corrupt("hme-catalog.v1.json", catalogJSON(selected: UUID().uuidString.lowercased()), "dangling selection")
corrupt("hme-catalog.v1.json", catalogJSON(id: goodID.uppercased(), selected: goodID.uppercased()), "uppercase id")
corrupt("hme-catalog.v1.json", catalogJSON(schema: "true"), "boolean schema")
corrupt("hme-catalog.v1.json", catalogJSON(schema: "2"), "schema 2")
corrupt("hme-settings.v1.json", Data("{\"schemaVersion\":1,\"revision\":\"\(goodRevision)\",\"enabled\":1}".utf8), "numeric enabled")
corrupt("hme-settings.v1.json", Data("{\"schemaVersion\":1,\"revision\":\"x\",\"enabled\":true}".utf8), "bad revision")
corrupt("hme-settings.v1.json", Data("{\"schemaVersion\":1,\"revision\":\"\(goodRevision)\",\"enabled\":true,\"x\":1}".utf8), "extra settings key")

for file in ["hme-catalog.v1.json", "hme-settings.v1.json", "hme-catalog.lock", "hme-settings.lock"] {
    let (directory, _) = seeded()
    let target = isolated().appendingPathComponent("elsewhere")
    try manager.moveItem(at: directory.appendingPathComponent(file), to: target)
    try manager.createSymbolicLink(at: directory.appendingPathComponent(file), withDestinationURL: target)
    untouched(directory) { require(reader(directory).readSelection() == nil, "Symlinked " + file) }
}

do {
    let (directory, _) = seeded()
    try manager.removeItem(at: directory.appendingPathComponent("hme-catalog.v1.json"))
    try manager.createDirectory(at: directory.appendingPathComponent("hme-catalog.v1.json"), withIntermediateDirectories: false)
    require(reader(directory).readSelection() == nil, "Directory instead of catalog")
}

do {
    let (directory, _) = seeded()
    try manager.removeItem(at: directory.appendingPathComponent("hme-settings.lock"))
    untouched(directory) { require(reader(directory).readSelection() == nil, "Missing lock fails closed") }
}

for name in ["catalog", "settings"] {
    let (directory, _) = seeded()
    let descriptor = open(directory.appendingPathComponent("hme-" + name + ".lock").path, O_RDWR | O_CLOEXEC)
    require(descriptor >= 0 && flock(descriptor, LOCK_EX | LOCK_NB) == 0, "Test lock")
    untouched(directory) { require(reader(directory).readSelection() == nil, "Held " + name + " lock") }
    flock(descriptor, LOCK_UN); close(descriptor)
    require(reader(directory).readSelection() != nil, "Recovers after " + name + " lock release")
}

do {
    let (directory, writer) = seeded()
    _ = reader(directory).readSelection()
    _ = try writer.addAndSelect("later@icloud.com")
}

for (file, protection) in [("hme-catalog.v1.json", FileProtectionType.complete), ("hme-journal.v1.json", .complete),
                           ("hme-settings.v1.json", .completeUntilFirstUserAuthentication),
                           ("hme-site-rules.v1.json", .completeUntilFirstUserAuthentication), ("unknown.json", .complete)]
{
    require(HmeSystemIO.protection(for: file) == protection, "Protection class of " + file)
}

runPresenterChecks()
runDatasetChecks()

for url in cleanup { try? manager.removeItem(at: url) }
print("keyboard contract ok")
