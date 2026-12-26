import Foundation

func require(_ condition: @autoclosure () throws -> Bool, _ message: String) {
    do { if try condition() { return } } catch {}
    FileHandle.standardError.write(Data((message + "\n").utf8)); exit(1)
}

func rejects(_ expected: String, _ message: String, _ body: () throws -> Void) {
    do { try body() } catch let error as HmeError {
        return require(error.code == expected, message + ": wrong error " + error.code)
    } catch { return require(false, message + ": unexpected error") }
    require(false, message + ": expected " + expected)
}

let manager = FileManager.default
/// The Node harness owns this directory, so fixtures are removed even after exit(1), a crash or a timeout.
let fixtureBase = ProcessInfo.processInfo.environment["IFAKERX_TEST_FIXTURE_ROOT"]
    .map { URL(fileURLWithPath: $0, isDirectory: true) } ?? manager.temporaryDirectory
let root = fixtureBase.appendingPathComponent("ifakerx-hme-boundaries-" + UUID().uuidString)
func makeDirectory() -> URL {
    let directory = root.appendingPathComponent(UUID().uuidString)
    try! manager.createDirectory(at: directory, withIntermediateDirectories: true)
    return directory
}

func names(_ directory: URL) -> [String] { try! manager.contentsOfDirectory(atPath: directory.path).sorted() }

struct Seed { let directory: URL; let store: NativeHmeStore; let preferences: HmePreferences; let catalog: HmeCatalog; let siteRules: HmeSiteRules }
func seeded() -> Seed {
    let directory = makeDirectory()
    let store = NativeHmeStore(directory: directory, waitForLock: {})
    let preferences = try! store.setEnabled(true, expectedRevision: try! store.readPreferences().revision)
    let siteRules = try! store.addExcludedOrigin("https://kept.example.org", expectedRevision: try! store.readSiteRules().revision)
    return Seed(directory: directory, store: store, preferences: preferences, catalog: try! store.addAndSelect("kept@icloud.com"), siteRules: siteRules)
}

/// One document or lock, with the read and the write that must both refuse it.
struct Target { let file: String; let code: String; let read: (Seed) throws -> Void; let write: (Seed) throws -> Void }
let settings = (code: "settings-unavailable", read: { (seed: Seed) throws in _ = try seed.store.readPreferences() },
                write: { (seed: Seed) throws in _ = try seed.store.setEnabled(false, expectedRevision: seed.preferences.revision) })
let catalog = (code: "catalog-unavailable", read: { (seed: Seed) throws in _ = try seed.store.readCatalog() },
               write: { (seed: Seed) throws in _ = try seed.store.replaceSelectedAddress("other@icloud.com", expectedRevision: seed.catalog.revision) })
let siteRules = (code: "site-rules-unavailable", read: { (seed: Seed) throws in _ = try seed.store.readSelectionWithRules() },
                 write: { (seed: Seed) throws in _ = try seed.store.removeExcludedOrigin("https://kept.example.org", expectedRevision: seed.siteRules.revision) })
let targets = [
    Target(file: "hme-site-rules.v1.json", code: siteRules.code, read: siteRules.read, write: siteRules.write),
    Target(file: "hme-site-rules.lock", code: siteRules.code, read: siteRules.read, write: siteRules.write),
    Target(file: "hme-settings.v1.json", code: settings.code, read: settings.read, write: settings.write),
    Target(file: "hme-settings.lock", code: settings.code, read: settings.read, write: settings.write),
    Target(file: "hme-catalog.v1.json", code: catalog.code, read: catalog.read, write: catalog.write),
    Target(file: "hme-catalog.lock", code: catalog.code, read: catalog.read, write: catalog.write),
]
func refuses(_ target: Target, _ seed: Seed, _ label: String) {
    rejects(target.code, label + " read") { try target.read(seed) }
    rejects(target.code, label + " write") { try target.write(seed) }
    require(!names(seed.directory).contains { $0.hasPrefix(".hme-") }, label + " left a temporary file")
}

for target in targets {
    for dangling in [false, true] {
        let label = target.file + (dangling ? " dangling link" : " link")
        let seed = seeded(), file = seed.directory.appendingPathComponent(target.file)
        let outside = makeDirectory().appendingPathComponent("target"), original = try Data(contentsOf: file)
        try manager.removeItem(at: file)
        if !dangling { try original.write(to: outside) }
        try manager.createSymbolicLink(at: file, withDestinationURL: outside)
        refuses(target, seed, label)
        require(dangling ? !manager.fileExists(atPath: outside.path) : try Data(contentsOf: outside) == original, label + " target changed")
        require(try manager.destinationOfSymbolicLink(atPath: file.path) == outside.path, label + " was replaced")
    }
    let seed = seeded(), file = seed.directory.appendingPathComponent(target.file), kept = file.appendingPathComponent("kept.txt")
    try manager.removeItem(at: file)
    try manager.createDirectory(at: file, withIntermediateDirectories: false)
    try Data("kept".utf8).write(to: kept)
    refuses(target, seed, target.file + " directory")
    require(try Data(contentsOf: kept) == Data("kept".utf8) && names(file) == ["kept.txt"], target.file + " directory changed")
}

// 131072 bytes is the last accepted size; trailing spaces keep the JSON valid, so only the size can be refused.
for target in targets where target.file.hasSuffix(".json") {
    let seed = seeded(), file = seed.directory.appendingPathComponent(target.file)
    let original = try Data(contentsOf: file)
    func pad(to size: Int) throws -> Data { original + Data(repeating: 0x20, count: size - original.count) }
    let largest = try pad(to: 131072), oversized = try pad(to: 131073)
    try largest.write(to: file)
    require(try seed.store.readPreferences() == seed.preferences && seed.store.readCatalog() == seed.catalog && seed.store.readSiteRules() == seed.siteRules, target.file + " at the limit")
    try oversized.write(to: file)
    refuses(target, seed, target.file + " over the limit")
    require(try Data(contentsOf: file) == oversized, target.file + " over the limit was overwritten")
    try original.write(to: file)
    try target.write(seed)
    try target.read(seed)
}

// The writer has the same limit, and an existing directory fails the rename only after its temporary file exists.
do {
    let directory = makeDirectory(), io = HmeSystemIO()
    let file = directory.appendingPathComponent("document")
    try io.write(Data(repeating: 0x20, count: 131072), to: file)
    rejects("journal-full", "Oversized write") { try io.write(Data(repeating: 0x20, count: 131073), to: file) }
    require(try Data(contentsOf: file).count == 131072 && names(directory) == ["document"], "Refused write changed the document")
    let occupied = directory.appendingPathComponent("occupied")
    try manager.createDirectory(at: occupied, withIntermediateDirectories: false)
    try Data("kept".utf8).write(to: occupied.appendingPathComponent("kept.txt"))
    rejects("journal-unavailable", "Replacing a directory") { try io.write(Data("{}".utf8), to: occupied) }
    require(names(directory) == ["document", "occupied"] && names(occupied) == ["kept.txt"], "Failed rename left files behind")
}

try manager.removeItem(at: root)
print("Native HME boundary checks passed")
