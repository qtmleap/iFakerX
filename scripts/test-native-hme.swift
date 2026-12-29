import CryptoKit
import Foundation

func require(_ condition: @autoclosure () throws -> Bool, _ message: String) {
    do { if try condition() { return } } catch {}
    FileHandle.standardError.write(Data((message + "\n").utf8)); exit(1)
}

func rejects(_ expected: String, _ body: () throws -> Void) {
    do { try body(); require(false, "Expected " + expected) }
    catch let error as HmeError { require(error.code == expected, "Wrong bounded error " + error.code) }
    catch { require(false, "Unexpected error") }
}

let profile = "11111111-2222-4333-8444-555555555555"
let profileKey = "profile-test-key"
require(NativeSourceProfile.identifier(in: [:], key: profileKey) == "default", "Absent profile metadata identifies normal browsing")
require(NativeSourceProfile.identifier(in: nil, key: profileKey) == nil, "Missing userInfo must not become normal browsing")
let profileUUID = UUID(uuidString: profile)!
require(NativeSourceProfile.identifier(in: [profileKey: profileUUID], key: profileKey)?.lowercased() == profile, "UUID profile metadata is preserved")
require(NativeSourceProfile.identifier(in: [profileKey: profileUUID as NSUUID], key: profileKey)?.lowercased() == profile, "NSUUID profile metadata is preserved")
for invalid: Any in ["default", "DEFAULT", profile, NSNull(), 1] {
    require(NativeSourceProfile.identifier(in: [profileKey: invalid], key: profileKey) == nil, "Malformed present metadata must fail closed")
}

if CommandLine.arguments.count == 4 && CommandLine.arguments[1] == "--claim" {
    let childStore = NativeHmeStore(directory: URL(fileURLWithPath: CommandLine.arguments[2]))
    rejects("invalid-transition") { _ = try childStore.claim(operationId: CommandLine.arguments[3], stage: "generate", sourceProfile: profile) }
    exit(0)
}

let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
defer { try? FileManager.default.removeItem(at: directory) }
let store = NativeHmeStore(directory: directory)
let initial = try store.readPreferences()
require(!initial.enabled, "HME must start OFF")
require(try store.readPreferences() == initial, "Missing settings must create a stable revision")
_ = try store.setEnabled(true, expectedRevision: initial.revision)
rejects("settings-changed") { _ = try store.setEnabled(false, expectedRevision: initial.revision) }
let operation = try store.begin(origin: "https://signup.example.org", sourceProfile: profile)
require(operation.phase == "prepared" && operation.digest == nil, "Candidate does not exist before generate")
require(operation.salt.count == 64 && operation.label.hasPrefix("iFakerX-hme-v1-"), "Native must create salt and label")
require(try store.begin(origin: operation.origin, sourceProfile: profile).id == operation.id, "One operation per origin")
let defaultOperation = try store.begin(origin: operation.origin, sourceProfile: "default")
require(defaultOperation.id != operation.id && defaultOperation.profile == "default", "Default and UUID namespaces must remain distinct")
require(try store.begin(origin: operation.origin, sourceProfile: "default").id == defaultOperation.id, "Default operation must survive journal reload")
rejects("profile-mismatch") { _ = try store.readOperation(operationId: defaultOperation.id, sourceProfile: profile) }
rejects("profile-mismatch") { _ = try store.readOperation(operationId: operation.id, sourceProfile: "default") }
rejects("unsupported-profile") { _ = try store.begin(origin: operation.origin, sourceProfile: "DEFAULT") }
rejects("invalid-transition") { _ = try store.claim(operationId: operation.id, stage: "reserve", sourceProfile: profile) }
_ = try store.claim(operationId: operation.id, stage: "generate", sourceProfile: profile)
let child = Process()
child.executableURL = URL(fileURLWithPath: CommandLine.arguments[0])
child.arguments = ["--claim", directory.path, operation.id]
try child.run(); child.waitUntilExit()
require(child.terminationStatus == 0, "Consumed claim must survive another process")
let digest = String(repeating: "a", count: 64)
_ = try store.recordCandidate(operationId: operation.id, digest: digest, sourceProfile: profile)
_ = try store.claim(operationId: operation.id, stage: "reserve", sourceProfile: profile)
_ = try store.markUncertain(operationId: operation.id, stage: "reserve", sourceProfile: profile)
rejects("invalid-transition") { _ = try store.claim(operationId: operation.id, stage: "reserve", sourceProfile: profile) }
_ = try store.markConfirmed(operationId: operation.id, digest: digest, sourceProfile: profile)
require(try store.readOperation(operationId: operation.id, sourceProfile: profile).phase == "confirmed", "Exact read-only recovery may confirm")
rejects("profile-mismatch") { _ = try store.readOperation(operationId: operation.id, sourceProfile: UUID().uuidString) }
let settings = try store.readPreferences()
MainActor.assumeIsolated {
    let model = HmeSettingsModel(store: store, supported: true, worker: .immediate())
    require(model.enabled && model.canEdit, "Model must show persisted ON")
    model.setEnabled(false)
    require(!model.enabled && model.canEdit, "Model must persist OFF")
    let reopened = HmeSettingsModel(store: store, supported: true, worker: .immediate())
    require(!reopened.enabled, "Recreated model must read OFF")
    let unavailable = HmeSettingsModel(store: NativeHmeStore(directory: nil), supported: true, worker: .immediate())
    unavailable.setEnabled(true)
    require(!unavailable.enabled && !unavailable.canEdit, "Unavailable settings must not display false ON")
    let unsupported = HmeSettingsModel(store: store, supported: false, worker: .immediate())
    require(!unsupported.canEdit && unsupported.errorCode == "unsupported", "Old OS remains unsupported without blocking core")
}

let currentSettings = try store.readPreferences()
_ = try store.setEnabled(false, expectedRevision: currentSettings.revision)
require(try store.readOperation(operationId: operation.id, sourceProfile: profile).digest == digest, "OFF must preserve journal")
rejects("hme-disabled") { _ = try store.begin(origin: "https://other.example.org", sourceProfile: profile) }
let bridge = NativeHmeBridge(store: store)
let request: [String: Any] = ["channel": "ifakerx-hme", "protocol": 1, "requestId": UUID().uuidString, "operation": "get-preferences"]
let response = bridge.response(to: request, sourceProfile: profile)
require(response["ok"] as? Bool == true && (response["context"] as? [String: String])?["profileId"] == profile, "Bridge context comes from handler")
require(Set(response.keys) == ["protocol", "requestId", "ok", "context", "preferences", "siteRules"], "Preferences response shape is exact")
require(try NSDictionary(dictionary: response["siteRules"] as! [String: Any]).isEqual(to: store.readSiteRules().dictionary), "Bridge returns the stored site rules")
require(bridge.response(to: request, sourceProfile: nil)["reason"] as? String == "unsupported-profile", "Missing native profile must fail closed")
require(bridge.response(to: request, sourceProfile: "default")["ok"] as? Bool == true, "Explicit default profile must be accepted")
require(bridge.response(to: request, sourceProfile: "DEFAULT")["reason"] as? String == "unsupported-profile", "Default namespace is case sensitive")
var malicious = request; malicious["profileId"] = profile
require(bridge.response(to: malicious, sourceProfile: profile)["reason"] as? String == "invalid-request", "Requests cannot select a profile")
malicious = request; malicious["alias"] = "canary-secret@example.org"
require(bridge.response(to: malicious, sourceProfile: profile)["reason"] as? String == "invalid-request", "Raw aliases must not enter native storage")
for file in try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil) {
    require(try !(String(data: Data(contentsOf: file), encoding: .utf8) ?? "").contains("canary-secret"), "Secret canary must not persist")
}

try Data("{\"schemaVersion\":9}".utf8).write(to: directory.appendingPathComponent("hme-settings.v1.json"))
rejects("settings-unavailable") { _ = try store.readPreferences() }
require(try store.readOperation(operationId: operation.id, sourceProfile: profile).phase == "confirmed", "Preferences corruption must not erase journal")
let faultDirectory = directory.appendingPathComponent("faults")
try FileManager.default.createDirectory(at: faultDirectory, withIntermediateDirectories: true)
let goodStore = NativeHmeStore(directory: faultDirectory)
let faultPreferences = try goodStore.readPreferences()
_ = try goodStore.setEnabled(true, expectedRevision: faultPreferences.revision)
let beforeFault = try goodStore.begin(origin: "https://fault.example.org", sourceProfile: profile)
struct FailedJournalIO: HmeFileIO {
    func read(_ url: URL) throws -> Data? { try HmeSystemIO().read(url) }
    func write(_ data: Data, to url: URL) throws {
        if url.lastPathComponent == "hme-journal.v1.json" { throw HmeError("journal-unavailable") }
        try HmeSystemIO().write(data, to: url)
    }
}

let failingStore = NativeHmeStore(directory: faultDirectory, io: FailedJournalIO())
rejects("journal-unavailable") { _ = try failingStore.claim(operationId: beforeFault.id, stage: "generate", sourceProfile: profile) }
require(try goodStore.readOperation(operationId: beforeFault.id, sourceProfile: profile).phase == "prepared", "Failed durable write must not yield a send permit")
let descriptor = open(faultDirectory.appendingPathComponent("hme-journal.lock").path, O_RDWR)
require(descriptor >= 0 && flock(descriptor, LOCK_EX | LOCK_NB) == 0, "Test must acquire separate journal lock")
rejects("journal-unavailable") { _ = try goodStore.readOperation(operationId: beforeFault.id, sourceProfile: profile) }
flock(descriptor, LOCK_UN); close(descriptor)
for index in 1 ..< 100 { _ = try goodStore.begin(origin: "https://site\(index).example.org", sourceProfile: profile) }
rejects("journal-full") { _ = try goodStore.begin(origin: "https://overflow.example.org", sourceProfile: profile) }
try Data(repeating: 32, count: 131073).write(to: faultDirectory.appendingPathComponent("hme-journal.v1.json"))
rejects("journal-unavailable") { _ = try goodStore.readOperation(operationId: beforeFault.id, sourceProfile: profile) }

let catalogDirectory = directory.appendingPathComponent("catalog")
try FileManager.default.createDirectory(at: catalogDirectory, withIntermediateDirectories: true)
let catalogStore = NativeHmeStore(directory: catalogDirectory)
let emptyCatalog = try catalogStore.readCatalog()
require(emptyCatalog.entries.isEmpty && emptyCatalog.selectedId == nil && hmeIsUUID(emptyCatalog.revision), "Catalog starts empty")
require(try catalogStore.readCatalog().revision == emptyCatalog.revision, "Missing catalog creates a stable revision")
for bad in ["a@example.org", "a@icloud.com.evil.org", "a@privaterelay.appleid.com", "é@icloud.com", "a b@icloud.com", "@icloud.com", "a@@icloud.com", "", "a@icloud.com.", "a@me.com"] {
    rejects("invalid-address") { _ = try catalogStore.addAndSelect(bad) }
}

let first = try catalogStore.addAndSelect("  Alpha.Beta_1@iCloud.com ")
require(first.entries.count == 1 && first.entries[0].address == "alpha.beta_1@icloud.com" && first.selectedId == first.entries[0].id, "Add-and-select normalizes and selects")
require(first.revision != emptyCatalog.revision, "Mutation changes revision")
let again = try catalogStore.addAndSelect("alpha.beta_1@icloud.com")
require(again.entries.count == 1 && again.selectedId == first.selectedId, "Duplicate add reuses entry")
let second = try catalogStore.addAndSelect("second@icloud.com")
require(second.entries.count == 2 && second.selectedId == second.entries[1].id, "Second add selects new entry")
let reselected = try catalogStore.select(first.entries[0].id)
require(reselected.selectedId == first.entries[0].id, "Select existing entry")
rejects("invalid-request") { _ = try catalogStore.select(UUID().uuidString.lowercased()) }
rejects("invalid-request") { _ = try catalogStore.remove("not-a-uuid") }
let keepSelected = try catalogStore.remove(second.entries[1].id)
require(keepSelected.entries.count == 1 && keepSelected.selectedId == first.entries[0].id, "Removing other entry keeps selection")
let cleared = try catalogStore.remove(first.entries[0].id)
require(cleared.entries.isEmpty && cleared.selectedId == nil, "Last delete clears selection")
let fullDirectory = directory.appendingPathComponent("full")
try FileManager.default.createDirectory(at: fullDirectory, withIntermediateDirectories: true)
let fullStore = NativeHmeStore(directory: fullDirectory)
for index in 0 ..< 50 { _ = try fullStore.addAndSelect("user\(index)@icloud.com") }
rejects("catalog-full") { _ = try fullStore.addAndSelect("overflow@icloud.com") }
require(try fullStore.addAndSelect("user7@icloud.com").entries.count == 50, "Duplicate at capacity reuses")
let catalogFile = fullDirectory.appendingPathComponent("hme-catalog.v1.json")
let goodCatalog = try Data(contentsOf: catalogFile)
let corrupt: [String] = [
    "{", "[]", "{\"schemaVersion\":2,\"revision\":\"\(UUID().uuidString)\",\"entries\":[],\"selectedId\":null}",
    "{\"schemaVersion\":1,\"revision\":\"bad\",\"entries\":[],\"selectedId\":null}",
    "{\"schemaVersion\":1,\"revision\":\"\(UUID().uuidString)\",\"entries\":[],\"selectedId\":\"\(UUID().uuidString)\"}",
    "{\"schemaVersion\":1,\"revision\":\"\(UUID().uuidString)\",\"entries\":[],\"selectedId\":null,\"extra\":1}",
    "{\"schemaVersion\":1,\"revision\":\"\(UUID().uuidString)\",\"entries\":[{\"id\":\"\(UUID().uuidString)\",\"address\":\"x@example.org\"}],\"selectedId\":null}",
]
for text in corrupt {
    try Data(text.utf8).write(to: catalogFile)
    rejects("catalog-unavailable") { _ = try fullStore.readCatalog() }
    rejects("catalog-unavailable") { _ = try fullStore.addAndSelect("fresh@icloud.com") }
}

try goodCatalog.write(to: catalogFile)
require(try fullStore.readCatalog().entries.count == 50, "Valid catalog reads back")
rejects("catalog-unavailable") { _ = try NativeHmeStore(directory: nil).readCatalog() }
struct FailedCatalogIO: HmeFileIO {
    func read(_ url: URL) throws -> Data? { try HmeSystemIO().read(url) }
    func write(_ data: Data, to url: URL) throws { throw HmeError("journal-unavailable") }
}

rejects("catalog-unavailable") { _ = try NativeHmeStore(directory: fullDirectory, io: FailedCatalogIO()).remove(fullStore.readCatalog().entries[0].id) }
require(try fullStore.readCatalog().entries.count == 50, "Failed write leaves catalog intact")

let selectedDirectory = directory.appendingPathComponent("selected")
try FileManager.default.createDirectory(at: selectedDirectory, withIntermediateDirectories: true)
let selectedStore = NativeHmeStore(directory: selectedDirectory)
let selectedBridge = NativeHmeBridge(store: selectedStore)
for operation in ["begin", "claim", "record-candidate", "mark-uncertain", "mark-confirmed", "read-operation"] {
    let deprecated: [String: Any] = ["channel": "ifakerx-hme", "protocol": 1, "requestId": UUID().uuidString, "operation": operation,
                                     "origin": "https://deprecated.example.org"]
    require(selectedBridge.response(to: deprecated, sourceProfile: profile)["reason"] as? String == "invalid-request", "Active bridge rejects legacy operation " + operation)
}

let selectedRequest: [String: Any] = ["channel": "ifakerx-hme", "protocol": 1, "requestId": UUID().uuidString, "operation": "get-selected"]
func selection(_ response: [String: Any]) -> [String: Any]? { response["selection"] as? [String: Any] }
var selectedResponse = selectedBridge.response(to: selectedRequest, sourceProfile: profile)
require(selectedResponse["ok"] as? Bool == true && (selectedResponse["context"] as? [String: String])?["profileId"] == profile, "get-selected derives profile")
require(selection(selectedResponse)?["alias"] is NSNull && (selection(selectedResponse)?["preferences"] as? [String: Any])?["enabled"] as? Bool == false, "Empty disabled selection has null alias")
let chosen = try selectedStore.addAndSelect("bridge@icloud.com")
selectedResponse = selectedBridge.response(to: selectedRequest, sourceProfile: profile)
require(selection(selectedResponse)?["alias"] is NSNull, "Disabled preferences hide alias")
let selectedPreferences = try selectedStore.readPreferences()
_ = try selectedStore.setEnabled(true, expectedRevision: selectedPreferences.revision)
selectedResponse = selectedBridge.response(to: selectedRequest, sourceProfile: "default")
require(selection(selectedResponse)?["alias"] as? String == "bridge@icloud.com" && selection(selectedResponse)?["revision"] as? String == chosen.revision, "Enabled selection returns alias and catalog revision")
require(Set(selection(selectedResponse)!.keys) == ["revision", "preferences", "siteRules", "alias"], "Selection shape is exact")
require(Set(selectedResponse.keys) == ["protocol", "requestId", "ok", "context", "selection"], "Response shape is exact")
var pinnedRequest = selectedRequest
pinnedRequest["catalogRevision"] = chosen.revision
pinnedRequest["preferencesRevision"] = try selectedStore.readPreferences().revision
require(selectedBridge.response(to: pinnedRequest, sourceProfile: profile)["reason"] as? String == "invalid-request", "Two of three revision guards are refused")
pinnedRequest["siteRulesRevision"] = try selectedStore.readSiteRules().revision
require(selection(selectedBridge.response(to: pinnedRequest, sourceProfile: profile))?["alias"] as? String == "bridge@icloud.com", "Conditional selected read accepts matching snapshots")
_ = try selectedStore.select(chosen.selectedId!)
require(selectedBridge.response(to: pinnedRequest, sourceProfile: profile)["reason"] as? String == "settings-changed", "Selection mutations cancel pinned reads before disclosure")
var incompletePin = selectedRequest; incompletePin["catalogRevision"] = chosen.revision
require(selectedBridge.response(to: incompletePin, sourceProfile: profile)["reason"] as? String == "invalid-request", "All revision guards are required together")
for operation in ["begin", "claim", "record-candidate", "mark-uncertain", "mark-confirmed", "read-operation"] {
    var deprecated: [String: Any] = ["channel": "ifakerx-hme", "protocol": 1, "requestId": UUID().uuidString, "operation": operation]
    if operation == "begin" { deprecated["origin"] = "https://deprecated.example.org" }
    else {
        deprecated["operationId"] = UUID().uuidString.lowercased()
        if ["claim", "mark-uncertain"].contains(operation) { deprecated["stage"] = "generate" }
        if ["record-candidate", "mark-confirmed"].contains(operation) { deprecated["digest"] = String(repeating: "0", count: 64) }
    }
    require(selectedBridge.response(to: deprecated, sourceProfile: profile)["reason"] as? String == "invalid-request", "Enabled active bridge rejects legacy operation " + operation)
}

require(!FileManager.default.fileExists(atPath: selectedDirectory.appendingPathComponent("hme-journal.v1.json").path), "Rejected legacy IPC must not create a journal")
final class ChangedPreferencesIO: HmeFileIO {
    var changed = false
    func read(_ url: URL) throws -> Data? {
        let data = try HmeSystemIO().read(url)
        if url.lastPathComponent == "hme-catalog.v1.json" && !changed {
            changed = true
            let preferences = url.deletingLastPathComponent().appendingPathComponent("hme-settings.v1.json")
            let disabled = HmePreferences(revision: UUID().uuidString.lowercased(), enabled: false)
            try HmeSystemIO().write(JSONSerialization.data(withJSONObject: disabled.dictionary), to: preferences)
        }
        return data
    }

    func write(_ data: Data, to url: URL) throws { try HmeSystemIO().write(data, to: url) }
}

let racingBridge = NativeHmeBridge(store: NativeHmeStore(directory: selectedDirectory, io: ChangedPreferencesIO()))
require(racingBridge.response(to: selectedRequest, sourceProfile: profile)["reason"] as? String == "settings-changed", "No alias release if preferences change during catalog read")
_ = try selectedStore.remove(chosen.selectedId!)
require(selection(selectedBridge.response(to: selectedRequest, sourceProfile: profile))?["alias"] is NSNull, "No selected entry yields null alias")
require(selectedBridge.response(to: selectedRequest, sourceProfile: nil)["reason"] as? String == "unsupported-profile", "get-selected needs trusted profile")
require(selectedBridge.response(to: selectedRequest, sourceProfile: "DEFAULT")["reason"] as? String == "unsupported-profile", "get-selected rejects malformed profile")
for key in ["profileId", "alias", "origin", "operationId"] {
    var extra = selectedRequest; extra[key] = "x"
    require(selectedBridge.response(to: extra, sourceProfile: profile)["reason"] as? String == "invalid-request", "get-selected rejects extra field " + key)
}

try Data("{".utf8).write(to: selectedDirectory.appendingPathComponent("hme-catalog.v1.json"))
require(selectedBridge.response(to: selectedRequest, sourceProfile: profile)["reason"] as? String == "catalog-unavailable", "Corrupt catalog fails closed")

let slotDirectory = directory.appendingPathComponent("slot")
try FileManager.default.createDirectory(at: slotDirectory, withIntermediateDirectories: true)
let slotStore = NativeHmeStore(directory: slotDirectory)
let slotEmpty = try slotStore.readCatalog()
for bad in ["a@example.org", "", "a@icloud.com.evil.org"] {
    rejects("invalid-address") { _ = try slotStore.replaceSelectedAddress(bad, expectedRevision: slotEmpty.revision) }
}

rejects("invalid-request") { _ = try slotStore.replaceSelectedAddress("slot@icloud.com", expectedRevision: "not-a-uuid") }
rejects("settings-changed") { _ = try slotStore.replaceSelectedAddress("slot@icloud.com", expectedRevision: UUID().uuidString.lowercased()) }
require(try slotStore.readCatalog() == slotEmpty, "Invalid or stale replacement preserves catalog")
let slotOne = try slotStore.replaceSelectedAddress(" Slot.One@iCloud.com ", expectedRevision: slotEmpty.revision)
require(slotOne.entries.count == 1 && slotOne.entries[0].address == "slot.one@icloud.com" && slotOne.selectedId == slotOne.entries[0].id && slotOne.revision != slotEmpty.revision, "Empty to one selected entry")
rejects("settings-changed") { _ = try slotStore.replaceSelectedAddress("slot.two@icloud.com", expectedRevision: slotEmpty.revision) }
require(try slotStore.readCatalog() == slotOne, "Stale setup must not overwrite a newer choice")
let slotSame = try slotStore.replaceSelectedAddress("slot.one@icloud.com", expectedRevision: slotOne.revision)
require(slotSame == slotOne, "Same sole selected address is idempotent")
let slotTwo = try slotStore.replaceSelectedAddress("slot.two@icloud.com", expectedRevision: slotOne.revision)
require(slotTwo.entries.count == 1 && slotTwo.entries[0].address == "slot.two@icloud.com" && slotTwo.selectedId == slotTwo.entries[0].id && slotTwo.entries[0].id != slotOne.entries[0].id, "Replacement keeps exactly one entry")
let slotThree = try slotStore.replaceSelectedAddress("slot.three@icloud.com", expectedRevision: slotTwo.revision)
let slotReopened = try slotStore.readCatalog()
require(slotThree.entries.count == 1 && slotReopened == slotThree, "Second replacement still one entry")
let legacyDirectory = directory.appendingPathComponent("legacy-slot")
try FileManager.default.createDirectory(at: legacyDirectory, withIntermediateDirectories: true)
let legacyStore = NativeHmeStore(directory: legacyDirectory)
let legacyFirst = try legacyStore.addAndSelect("legacy.a@icloud.com")
let legacyBoth = try legacyStore.addAndSelect("legacy.b@icloud.com")
require(try legacyStore.readCatalog() == legacyBoth && legacyBoth.entries.count == 2 && legacyBoth.selectedAddress == "legacy.b@icloud.com", "Legacy read keeps entries and explicit selection")
struct FailedSlotIO: HmeFileIO {
    func read(_ url: URL) throws -> Data? { try HmeSystemIO().read(url) }
    func write(_ data: Data, to url: URL) throws { throw HmeError("journal-unavailable") }
}

rejects("catalog-unavailable") { _ = try NativeHmeStore(directory: legacyDirectory, io: FailedSlotIO()).replaceSelectedAddress("legacy.c@icloud.com", expectedRevision: legacyBoth.revision) }
require(try legacyStore.readCatalog() == legacyBoth, "Failed replacement leaves legacy catalog unchanged")
let condensed = try legacyStore.replaceSelectedAddress("legacy.a@icloud.com", expectedRevision: legacyBoth.revision)
require(condensed.entries.count == 1 && condensed.entries[0].id == legacyFirst.entries[0].id && condensed.selectedId == condensed.entries[0].id, "Explicit Use condenses legacy catalog and reuses id")
let slotBridge = NativeHmeBridge(store: slotStore)
_ = try slotStore.setEnabled(true, expectedRevision: slotStore.readPreferences().revision)
let slotSelected = selection(slotBridge.response(to: selectedRequest, sourceProfile: profile))
require(slotSelected?["alias"] as? String == "slot.three@icloud.com" && slotSelected?["revision"] as? String == slotThree.revision && Set(slotSelected!.keys) == ["revision", "preferences", "siteRules", "alias"], "Bridge returns only the replaced alias")

MainActor.assumeIsolated {
    let modelDirectory = directory.appendingPathComponent("model")
    try! FileManager.default.createDirectory(at: modelDirectory, withIntermediateDirectories: true)
    let modelStore = NativeHmeStore(directory: modelDirectory)
    let model = HmeSettingsModel(store: modelStore, supported: true, worker: .immediate())
    require(model.entries.isEmpty && model.selectedAddress == nil, "Model starts with no addresses")
    require(!model.addAndSelect("disabled@icloud.com"), "OFF must block adding an address")
    require(try! modelStore.readCatalog().entries.isEmpty, "OFF must leave the catalog unchanged")
    model.setEnabled(true)
    require(!model.addAndSelect("bad@example.org") && model.catalogErrorCode == "invalid-address", "Model reports invalid address")
    require(model.addAndSelect("model@icloud.com") && model.selectedAddress == "model@icloud.com" && model.catalogErrorCode == nil, "Model add selects")
    _ = try! modelStore.addAndSelect("outside@icloud.com")
    model.reload()
    require(model.entries.count == 2 && model.selectedAddress == "outside@icloud.com", "Reload refreshes catalog")
    model.select(model.entries[0].id)
    require(model.selectedAddress == "model@icloud.com", "Model select")
    model.remove(model.entries[0].id)
    require(model.entries.count == 1 && model.selectedAddress == nil, "Model remove selected clears selection")
    model.setEnabled(false)
    let disabledCatalog = try! modelStore.readCatalog()
    require(!model.addAndSelect("blocked@icloud.com"), "Turning OFF must block a pending add")
    require(try! modelStore.readCatalog() == disabledCatalog, "Turning OFF preserves existing addresses and selection")
    model.setEnabled(true)
    require(model.addAndSelect("reenabled@icloud.com"), "Turning ON restores adding")
    require(model.entries.map(\.address) == ["outside@icloud.com", "reenabled@icloud.com"] && model.selectedAddress == "reenabled@icloud.com", "Adding keeps the other saved address")
    model.reload()
    require(model.enabled && model.canAddAddress && model.selectedAddress == "reenabled@icloud.com", "Foreground reload retains setup availability and selected value")
    let beforeStale = try! modelStore.readCatalog()
    let pinnedSetup = model.setupRevision!
    let newer = try! modelStore.replaceSelectedAddress("newer@icloud.com", expectedRevision: beforeStale.revision)
    require(!model.addAndSelect("stale@icloud.com") && model.catalogErrorCode == "settings-changed", "Pending stale setup cannot overwrite a newer selection")
    require(try! modelStore.readCatalog() == newer, "Rejected stale setup preserves the newer address")
    model.reload()
    require(!model.addAndSelect("stale@icloud.com", expectedRevision: pinnedSetup), "Foreground reload must not rebase an open setup")
    require(!model.addAndSelect("stale@icloud.com", expectedRevision: pinnedSetup), "Repeated stale Use remains rejected")
    require(try! modelStore.readCatalog() == newer, "Repeated stale Use preserves the newer address")
    let down = HmeSettingsModel(store: NativeHmeStore(directory: nil), supported: true, worker: .immediate())
    require(down.catalogErrorCode == "catalog-unavailable" && !down.addAndSelect("x@icloud.com"), "Unavailable catalog fails closed")
}

print("Native HME checks passed")
