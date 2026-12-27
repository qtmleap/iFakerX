import Foundation

func require(_ condition: @autoclosure () throws -> Bool, _ message: String) {
    do { if try condition() { return } } catch {}
    FileHandle.standardError.write(Data((message + "\n").utf8)); exit(1)
}

func rejects(_ expected: String, _ message: String, _ body: () throws -> Void) {
    do { try body(); require(false, message + ": expected " + expected) }
    catch let error as HmeError { require(error.code == expected, message + ": wrong error " + error.code) }
    catch { require(false, message + ": unexpected error") }
}

/// Holds a store lock through its own descriptor, exactly like another process would.
final class HeldLock {
    private var descriptor: Int32
    init(_ name: String, in directory: URL) {
        descriptor = open(directory.appendingPathComponent("hme-" + name + ".lock").path, O_RDWR | O_CLOEXEC)
        require(descriptor >= 0 && flock(descriptor, LOCK_EX | LOCK_NB) == 0, "Test must acquire the " + name + " lock")
    }

    func release() {
        guard descriptor >= 0 else { return }
        close(descriptor); descriptor = -1
    }
}

/// Replaces the sleep between attempts, so no test depends on wall-clock timing.
final class WaitProbe {
    var count = 0
    var action: (Int) -> Void = { _ in }
    func wait() { count += 1; action(count) }
    func reset(_ action: @escaping (Int) -> Void = { _ in }) { count = 0; self.action = action }
}

let retries = 3
/// The Node harness owns this directory, so fixtures are removed even after exit(1), a crash or a timeout.
let fixtureBase = ProcessInfo.processInfo.environment["IFAKERX_TEST_FIXTURE_ROOT"]
    .map { URL(fileURLWithPath: $0, isDirectory: true) } ?? FileManager.default.temporaryDirectory
let root = fixtureBase.appendingPathComponent(UUID().uuidString)
defer { try? FileManager.default.removeItem(at: root) }
func makeDirectory(_ name: String) throws -> URL {
    let directory = root.appendingPathComponent(name)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    return directory
}

let directory = try makeDirectory("contention")
let seed = NativeHmeStore(directory: directory)
_ = try seed.setEnabled(true, expectedRevision: seed.readPreferences().revision)
let seeded = try seed.addAndSelect("held@icloud.com")
let probe = WaitProbe()
let store = NativeHmeStore(directory: directory, waitForLock: probe.wait)

_ = try store.readSelectionWithRules()
require(probe.count == 0, "An uncontended read must not wait")
for name in ["catalog", "settings", "site-rules"] {
    for releaseAt in 1 ... retries {
        let held = HeldLock(name, in: directory)
        probe.reset { if $0 == releaseAt { held.release() } }
        let (preferences, catalog, _) = try store.readSelectionWithRules()
        require(preferences.enabled && catalog == seeded, "Released " + name + " lock must yield the stored selection")
        require(probe.count == releaseAt, "The read must succeed on the first attempt after release")
    }
}

let catalogFile = directory.appendingPathComponent("hme-catalog.v1.json")
let storedBytes = try Data(contentsOf: catalogFile)
for (name, code) in [("catalog", "catalog-unavailable"), ("settings", "settings-unavailable"), ("site-rules", "site-rules-unavailable")] {
    let held = HeldLock(name, in: directory)
    probe.reset()
    rejects(code, "Held " + name + " lock") { _ = try store.readSelectionWithRules() }
    require(probe.count == retries, "A held " + name + " lock must stop after a bounded number of waits")
    let request: [String: Any] = ["channel": "ifakerx-hme", "protocol": 1, "requestId": UUID().uuidString, "operation": "get-selected"]
    let response = NativeHmeBridge(store: store).response(to: request, sourceProfile: "default")
    require(response["ok"] as? Bool == false && response["reason"] as? String == code && response["selection"] == nil, "The bridge must disclose nothing under a held lock")
    held.release()
}

do {
    let held = HeldLock("catalog", in: directory)
    probe.reset()
    rejects("catalog-unavailable", "Write under a held lock") { _ = try store.replaceSelectedAddress("other@icloud.com", expectedRevision: seeded.revision) }
    held.release()
    require(try Data(contentsOf: catalogFile) == storedBytes, "A refused write must leave the catalog untouched")
    let real = HeldLock("catalog", in: directory)
    let start = DispatchTime.now().uptimeNanoseconds
    rejects("catalog-unavailable", "Default wait") { _ = try seed.readCatalog() }
    require(DispatchTime.now().uptimeNanoseconds - start >= 40_000_000, "The default store must really pause between attempts")
    real.release()
}

MainActor.assumeIsolated {
    probe.reset()
    let model = HmeSettingsModel(store: store, supported: true, worker: .immediate())
    require(model.selectedAddress == "held@icloud.com" && model.canAddAddress, "Model fixture starts loaded")
    for name in ["catalog", "settings"] {
        let held = HeldLock(name, in: directory)
        probe.reset { if $0 == retries { held.release() } }
        model.reload()
        require(probe.count == retries, "Reload must meet the held " + name + " lock")
        require(model.selectedAddress == "held@icloud.com" && model.canAddAddress, "Reload must keep the address when the " + name + " lock is released in time")
        require(model.catalogErrorCode == nil && model.errorCode == nil, "A short " + name + " contention must not surface an error")
    }
    let catalogLock = HeldLock("catalog", in: directory)
    probe.reset()
    model.reload()
    require(model.catalogErrorCode == "catalog-unavailable" && model.selectedAddress == nil && !model.canAddAddress, "A held catalog lock fails closed")
    catalogLock.release()
    let settingsLock = HeldLock("settings", in: directory)
    model.reload()
    require(model.errorCode == "settings-unavailable" && !model.enabled && !model.canEdit && !model.canAddAddress, "A held settings lock fails closed")
    settingsLock.release()
    let rulesLock = HeldLock("site-rules", in: directory)
    model.reload()
    require(model.siteRulesErrorCode == "site-rules-unavailable" && !model.canEditSiteRules && model.canAddAddress, "A held site rules lock only blocks the site list")
    rulesLock.release()
    model.reload()
    require(model.siteRulesErrorCode == nil && model.canEditSiteRules, "The site list recovers after release")
    require(model.selectedAddress == "held@icloud.com" && model.canAddAddress && model.errorCode == nil && model.catalogErrorCode == nil, "Reload recovers after release")
}

/// Pauses the first reader inside its critical section until a second reader is waiting for the lock.
final class PausingIO: HmeFileIO {
    let entered = DispatchSemaphore(value: 0)
    let resume = DispatchSemaphore(value: 0)
    func read(_ url: URL) throws -> Data? { try HmeSystemIO().read(url) }
    func write(_ data: Data, to url: URL) throws {
        entered.signal()
        guard resume.wait(timeout: .now() + 5) == .success else { throw HmeError("journal-unavailable") }
        try HmeSystemIO().write(data, to: url)
    }
}

let freshDirectory = try makeDirectory("first-read")
let pausing = PausingIO()
let finished = DispatchSemaphore(value: 0)
var firstRevision: String?
Thread.detachNewThread {
    firstRevision = try? NativeHmeStore(directory: freshDirectory, io: pausing).readCatalog().revision
    finished.signal()
}

require(pausing.entered.wait(timeout: .now() + 5) == .success, "The first reader must start initialization")
let peerProbe = WaitProbe()
peerProbe.reset { _ in
    pausing.resume.signal()
    require(finished.wait(timeout: .now() + 5) == .success, "The first reader must finish")
}

let peer = try NativeHmeStore(directory: freshDirectory, waitForLock: peerProbe.wait).readCatalog()
require(peerProbe.count == 1, "The second reader must wait for the exclusive lock")
require(firstRevision != nil && peer.revision == firstRevision, "Concurrent first reads must agree on one initialized revision")
print("Native HME concurrency checks passed")
