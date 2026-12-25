import Foundation

func require(_ condition: @autoclosure () throws -> Bool, _ message: String) {
    do { if try condition() { return } } catch {}
    FileHandle.standardError.write(Data((message + "\n").utf8)); exit(1)
}
func rejects(_ expected: String, _ message: String, _ body: () throws -> Void) {
    do { try body() } catch let error as HmeError {
        return require(error.code == expected, message + ": wrong error " + error.code)
    } catch let error as NativePolicyError {
        return require(error.code == expected, message + ": wrong error " + error.code)
    } catch { return require(false, message + ": unexpected error") }
    require(false, message + ": expected " + expected)
}

let manager = FileManager.default
// The Node harness owns this directory, so fixtures are removed even after exit(1), a crash or a timeout.
let fixtureBase = ProcessInfo.processInfo.environment["IFAKERX_TEST_FIXTURE_ROOT"]
    .map { URL(fileURLWithPath: $0, isDirectory: true) } ?? manager.temporaryDirectory
let container = fixtureBase.appendingPathComponent("ifakerx-container-" + UUID().uuidString)
try manager.createDirectory(at: container, withIntermediateDirectories: true)

func file(_ name: String) -> URL { container.appendingPathComponent(name) }
func bytes(_ names: [String]) throws -> [String: Data] {
    Dictionary(uniqueKeysWithValues: try names.map { ($0, try Data(contentsOf: file($0))) })
}
// Lock files are excluded: reads create them on demand and they never hold data.
func documents(hme: Bool) throws -> [String: Data] {
    try bytes(manager.contentsOfDirectory(atPath: container.path).filter { $0.hasPrefix("hme-") == hme && !$0.hasSuffix(".lock") })
}
let corrupt = Data("{not json".utf8)

let policyStore = NativePolicyStore(directory: container)
let hmeStore = NativeHmeStore(directory: container)

let excluded = ["https://blocked.example.org", "https://other.example.org"]
let json = "{\"version\":3,\"scopeConfirmed\":true,\"excludedOrigins\":[\"\(excluded[0])\",\"\(excluded[1])\"],\"siteOverrides\":[]}"
let policy = try policyStore.savePolicy(try JSONDecoder().decode(NativePolicy.self, from: Data(json.utf8)), expectedRevision: nil)
_ = try hmeStore.setEnabled(true, expectedRevision: try hmeStore.readPreferences().revision)
_ = try hmeStore.addAndSelect("kept@icloud.com")
let operation = try hmeStore.begin(origin: "https://signup.example.org", sourceProfile: "default")
let preferences = try hmeStore.readPreferences()
let catalog = try hmeStore.readCatalog()

let hmeDocuments = try documents(hme: true)
let policyDocuments = try documents(hme: false)
require(Set(hmeDocuments.keys) == ["hme-settings.v1.json", "hme-catalog.v1.json", "hme-journal.v1.json"], "Unexpected HME files: \(hmeDocuments.keys.sorted())")
require(Set(policyDocuments.keys) == ["settings.v1.json", "settings.initialized.v1"], "Unexpected policy files: \(policyDocuments.keys.sorted())")
require(policy.policy.excludedOrigins.sorted() == excluded, "Exclusions must be seeded")

func requireHmeIntact(_ label: String) throws {
    require(try hmeStore.readPreferences() == preferences, label + ": preferences changed")
    require(try hmeStore.readCatalog() == catalog, label + ": catalog changed")
    let selection = try hmeStore.readSelection(catalogRevision: catalog.revision, preferencesRevision: preferences.revision)
    require(selection.0 == preferences && selection.1 == catalog, label + ": selection changed")
    require(try hmeStore.readOperation(operationId: operation.id, sourceProfile: "default") == operation, label + ": journal changed")
    require(try documents(hme: true) == hmeDocuments, label + ": HME bytes changed")
}
func requirePolicyIntact(_ label: String) throws {
    require(try policyStore.readSnapshot() == policy, label + ": policy changed")
    require(try policyStore.readRuntimeSnapshot() == policy, label + ": runtime policy changed")
    require(try documents(hme: false) == policyDocuments, label + ": policy bytes changed")
}

// A corrupt policy file must not reach the HME store.
try corrupt.write(to: file("settings.v1.json"))
rejects("native-invalid-settings", "Corrupt policy read") { _ = try policyStore.readSnapshot() }
rejects("native-invalid-settings", "Corrupt policy app preparation") { _ = try policyStore.prepareForApp() }
rejects("stale-settings", "Corrupt policy save") { _ = try policyStore.savePolicy(.defaults, expectedRevision: policy.revision) }
try requireHmeIntact("Corrupt policy")
try policyDocuments["settings.v1.json"]!.write(to: file("settings.v1.json"))
try requirePolicyIntact("Restored policy")

// A corrupt HME catalog must not reach the policy store.
try corrupt.write(to: file("hme-catalog.v1.json"))
rejects("catalog-unavailable", "Corrupt catalog read") { _ = try hmeStore.readCatalog() }
rejects("catalog-unavailable", "Corrupt catalog selection") { _ = try hmeStore.readSelection() }
rejects("catalog-unavailable", "Corrupt catalog save") { _ = try hmeStore.replaceSelectedAddress("other@icloud.com", expectedRevision: catalog.revision) }
try requirePolicyIntact("Corrupt catalog")
require(try Data(contentsOf: file("hme-catalog.v1.json")) == corrupt, "A corrupt catalog must not be overwritten")
try hmeDocuments["hme-catalog.v1.json"]!.write(to: file("hme-catalog.v1.json"))
try requireHmeIntact("Restored catalog")

// Resetting the policy, both from a healthy and from a corrupt state, must leave every HME file alone.
for damaged in [false, true] {
    let label = damaged ? "Reset of a corrupt policy" : "Policy reset"
    if damaged { try corrupt.write(to: file("settings.v1.json")) }
    let reset = try policyStore.resetPolicy()
    require(reset.revision != policy.revision && reset.policy.excludedOrigins.isEmpty, label + " did not reset the policy")
    require(try policyStore.readSnapshot() == reset, label + " was not stored")
    try requireHmeIntact(label)
}

require(!(try manager.contentsOfDirectory(atPath: container.path)).contains { $0.hasPrefix(".hme-") || $0.hasPrefix(".tmp-") }, "Temporary files remain")
try manager.removeItem(at: container)
print("Native container isolation checks passed")
