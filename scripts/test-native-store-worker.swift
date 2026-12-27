import Combine
import Foundation

// Drives both settings models with their production worker. Every wait below ends on a condition, not on elapsed time.

func require(_ condition: @autoclosure () throws -> Bool, _ message: String) {
    do { if try condition() { return } } catch {}
    FileHandle.standardError.write(Data((message + "\n").utf8)); exit(1)
}

@MainActor
func eventually(_ message: String, _ condition: () throws -> Bool) async throws {
    let clock = ContinuousClock()
    let deadline = clock.now + .seconds(5)
    while try !condition() {
        require(clock.now < deadline, "Timed out: " + message)
        try await Task.sleep(for: .milliseconds(1))
    }
}

@MainActor
extension NativeStoreWorker {
    /// Returns once every job issued so far has reported its outcome.
    func drain() async {
        await withCheckedContinuation { continuation in _ = run {} completion: {
            continuation.resume(); return true
        } }
    }
}

/// Holds file access until it is opened, and remembers whether any of it ran on the main thread.
final class Gate {
    private let condition = NSCondition()
    private var isOpen = true
    private var onMain = false
    private var waiting = 0
    private var failing = false
    var touchedMain: Bool { condition.withLock { onMain } }
    var isHolding: Bool { condition.withLock { waiting > 0 } }
    var failsWrites: Bool {
        get { condition.withLock { failing } }
        set { condition.withLock { failing = newValue } }
    }

    func close() { condition.withLock { isOpen = false } }
    func open() { condition.withLock { isOpen = true; condition.broadcast() } }
    func pass() {
        condition.lock()
        defer { condition.unlock() }
        // Waiting here would hang the test instead of failing it.
        if Thread.isMainThread { onMain = true; return }
        waiting += 1
        while !isOpen { condition.wait() }
        waiting -= 1
    }
}

struct GatedPolicyIO: NativePolicyFileIO {
    let gate: Gate
    func read(_ url: URL) throws -> Data? { gate.pass(); return try NativePolicySystemIO().read(url) }
    func remove(_ url: URL) throws { gate.pass(); try NativePolicySystemIO().remove(url) }
    func writeAtomically(_ data: Data, to url: URL) throws {
        gate.pass()
        if gate.failsWrites { throw NativePolicyIOFailure() }
        try NativePolicySystemIO().writeAtomically(data, to: url)
    }
}

struct GatedHmeIO: HmeFileIO {
    let gate: Gate
    func read(_ url: URL) throws -> Data? { gate.pass(); return try HmeSystemIO().read(url) }
    func write(_ data: Data, to url: URL) throws {
        gate.pass()
        if gate.failsWrites { throw HmeError("journal-unavailable") }
        try HmeSystemIO().write(data, to: url)
    }
}

let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
func makeDirectory(_ name: String) throws -> URL {
    let directory = root.appendingPathComponent(name)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    return directory
}

@MainActor
func exerciseSettings() async throws {
    let directory = try makeDirectory("settings"), gate = Gate()
    let disk = NativePolicyStore(directory: directory)
    let worker = NativeStoreWorker(label: "test-settings")
    let model = NativeSettingsModel(store: NativePolicyStore(directory: directory, io: GatedPolicyIO(gate: gate)), worker: worker)
    gate.close()
    model.reload()
    try await eventually("the first read starts") { gate.isHolding }
    require(model.snapshot == nil && !model.canEdit && model.settingsState == .ready, "A read in progress neither blocks the caller nor looks like a problem")
    gate.open()
    await worker.drain()
    require(model.canEdit, "The first read is shown")
    let initial = model.snapshot!

    // A reload that started before two quick edits finishes after them.
    gate.close()
    model.reload()
    try await eventually("the reload starts") { gate.isHolding }
    require(model.snapshot == initial, "Reloading keeps the settings on screen")
    require(model.updateDefaults { $0.nameStyle = "female" } && model.updateDefaults { $0.fillTel = true }, "Edits are accepted while a job is running")
    func showsBoth() -> Bool {
        let behavior = model.snapshot?.policy.effectiveDefaultBehavior
        return behavior?.nameStyle == "female" && behavior?.fillTel == true
    }
    require(showsBoth() && !model.reloadNeeded, "Queued edits are visible at once but not reported as saved")
    let shown = model.snapshot!
    var regressed = false
    let observer = model.objectWillChange.receive(on: DispatchQueue.main).sink { _ in if !showsBoth() { regressed = true } }
    gate.open()
    model.reload()
    await worker.drain()
    require(model.reloadNeeded && model.snapshot == shown, "Both edits are reported as saved")
    require(!regressed && model.errorCode == nil, "An older outcome never replaces a newer edit")
    require(try disk.readSnapshot() == shown, "The predicted settings are exactly what was stored")
    observer.cancel()

    // Another process wins the race: the accepted edit is taken back and reported.
    var peer = shown.policy
    peer.excludedOrigins = ["https://peer.example.org"]
    let newer = try disk.savePolicy(peer, expectedRevision: shown.revision)
    require(model.addExcluded("https://late.example.org", expectedRevision: shown.revision), "A conflict is unknown until the store is read")
    await worker.drain()
    require(model.errorCode == "stale-settings" && model.snapshot == shown && !model.canEdit, "A refused edit is taken back")
    require(try disk.readSnapshot() == newer, "A refused edit never overwrites the other writer")
    require(!model.addExcluded("https://later.example.org", expectedRevision: newer.revision), "A revision the model does not show is refused at once")
    model.reload()
    await worker.drain()
    require(model.snapshot == newer && model.canEdit, "A reload recovers")
    let site = NativeSiteOverride(origin: "https://draft.example.org")
    var confirmed = await model.confirmed { model.saveSite(site, originalOrigin: nil, expectedRevision: newer.revision) }
    require(confirmed, "A stored edit is confirmed")
    var other = try disk.readSnapshot()
    require(other.policy.siteOverrides == [site], "A confirmed edit is on disk")
    other = try disk.savePolicy(peer, expectedRevision: other.revision)
    confirmed = await model.confirmed { model.saveSite(site, originalOrigin: site.origin, expectedRevision: model.snapshot?.revision) }
    require(!confirmed, "A conflict is not confirmed")
    confirmed = await model.confirmed { model.addExcluded("invalid", expectedRevision: model.snapshot?.revision) }
    require(!confirmed, "A rejected entry is not confirmed")
    model.reload()
    await worker.drain()
    require(model.snapshot == other && model.canEdit, "The model recovers from the refused draft")

    gate.failsWrites = true
    require(model.updateDefaults { $0.nameStyle = "male" } && model.updateDefaults { $0.fillTel = false }, "Both edits are accepted")
    await worker.drain()
    require(model.errorCode == "native-unavailable" && model.snapshot == other, "The cause is reported, not the edit that depended on it")
    gate.failsWrites = false
    model.dismissReloadNotice()
    require(model.reset(), "Reset is accepted")
    await worker.drain()
    require(try model.reloadNeeded && model.canEdit && disk.readSnapshot() == model.snapshot && model.snapshot?.policy == .defaults, "Reset is stored")
    require(!gate.touchedMain, "Settings files are never touched on the main thread")
}

@MainActor
func exerciseHme() async throws {
    let directory = try makeDirectory("hme"), gate = Gate()
    let disk = NativeHmeStore(directory: directory)
    gate.close()
    let worker = NativeStoreWorker(label: "test-hme")
    let model = HmeSettingsModel(store: NativeHmeStore(directory: directory, io: GatedHmeIO(gate: gate)), supported: true, worker: worker)
    try await eventually("the first read starts") { gate.isHolding }
    require(!model.canEdit && !model.enabled && model.errorCode == nil, "Creating the model does not wait for the files")
    gate.open()
    await worker.drain()
    require(model.canEdit, "The first read is shown")

    gate.close()
    model.reload()
    model.setEnabled(true)
    require(model.enabled, "The switch follows the tap")
    model.setEnabled(false)
    model.setEnabled(true)
    require(model.enabled && model.canEdit, "Quick taps build on each other")
    gate.open()
    await worker.drain()
    require(try disk.readPreferences().enabled && disk.readPreferences().revision == model.setupRevision?.preferences, "The last tap is stored")
    require(model.enabled && model.errorCode == nil, "The older reload does not turn the switch back")

    require(model.addAndSelect("a@icloud.com"), "Adding is accepted")
    await worker.drain()
    require(model.addAndSelect("b@icloud.com"), "Adding another is accepted")
    await worker.drain()
    require(model.entries.count == 2, "Both addresses are shown")
    let (first, second) = (model.entries[0].id, model.entries[1].id)
    gate.close()
    model.select(first)
    model.remove(second)
    require(model.selectedAddress == "a@icloud.com" && model.entries.count == 1, "Queued catalog changes are visible at once")
    require(model.addExcludedOrigin("https://z.example.org") && model.addExcludedOrigin("https://a.example.org") && model.removeExcludedOrigin("https://z.example.org"), "Site changes are accepted")
    require(!model.addExcludedOrigin("https://a.example.org") && model.siteRulesInputErrorCode == "duplicate-origin", "A wrong entry is refused at once")
    gate.open()
    await worker.drain()
    require(try disk.readSiteRules().excludedOrigins == ["https://a.example.org"] && model.excludedOrigins == ["https://a.example.org"], "Queued site changes are stored in order")
    let catalog = try disk.readCatalog()
    require(catalog.entries.map(\.id) == [first] && catalog.selectedId == first && model.catalogErrorCode == nil && model.siteRulesErrorCode == nil, "Queued changes are stored in order")

    let newer = try disk.addAndSelect("peer@icloud.com")
    model.remove(first)
    await worker.drain()
    require(model.catalogErrorCode == "settings-changed" && model.entries == newer.entries, "A refused removal is taken back and the stored list is shown")
    require(try disk.readCatalog() == newer, "A refused removal deletes nothing")

    var confirmed = await model.confirmed { model.addExcludedOrigin("https://b.example.org") }
    require(confirmed, "A stored site is confirmed")
    _ = try disk.addExcludedOrigin("https://c.example.org", expectedRevision: disk.readSiteRules().revision)
    confirmed = await model.confirmed { model.addExcludedOrigin("https://d.example.org") }
    require(!confirmed && model.siteRulesErrorCode == "settings-changed", "A conflicting site is not confirmed")

    // A reset issued after a slow reload wins, whatever that reload read.
    gate.close()
    model.reload()
    require(model.reset(), "Reset is accepted")
    gate.open()
    await worker.drain()
    require(!model.enabled && model.entries.isEmpty && model.excludedOrigins.isEmpty, "Reset is shown")
    let stored = try disk.readSelectionWithRules()
    require(!stored.0.enabled && stored.1.entries.isEmpty && stored.2.excludedOrigins.isEmpty, "Reset is stored")
    require(model.canEdit && model.canEditSiteRules && model.errorCode == nil && model.catalogErrorCode == nil, "Reset leaves an editable model without errors")
    require(!gate.touchedMain, "HME files are never touched on the main thread")
}

/// The setup sheet closes on `confirmed`, so a write that fails later or loses a race must not be answered with success.
@MainActor
func exerciseHmeSetupSave() async throws {
    let directory = try makeDirectory("hme-setup-save"), gate = Gate()
    let disk = NativeHmeStore(directory: directory)
    let worker = NativeStoreWorker(label: "test-hme-setup-save")
    let model = HmeSettingsModel(store: NativeHmeStore(directory: directory, io: GatedHmeIO(gate: gate)), supported: true, worker: worker)
    await worker.drain()
    model.setEnabled(true)
    await worker.drain()
    let empty = try disk.readCatalog()

    gate.close()
    gate.failsWrites = true
    let pinned = model.setupRevision
    var answer: Bool?
    let save = Task { answer = await model.confirmed { model.addAndSelect("a@icloud.com", expectedRevision: pinned) } }
    try await eventually("the save starts") { gate.isHolding }
    require(answer == nil, "A save in progress is not answered")
    gate.open()
    await save.value
    require(answer == false && model.catalogErrorCode == "catalog-unavailable", "A delayed write failure is not a success")
    require(try disk.readCatalog() == empty && model.entries.isEmpty && model.canAddAddress, "Nothing is stored and the setup can go on")

    gate.failsWrites = false
    let peer = try disk.addAndSelect("peer@icloud.com")
    let stale = model.setupRevision
    var confirmed = await model.confirmed { model.addAndSelect("a@icloud.com", expectedRevision: stale) }
    require(!confirmed && model.catalogErrorCode == "settings-changed", "A stale catalog revision is not a success")
    require(try disk.readCatalog() == peer && model.entries == peer.entries, "The other writer is kept and shown")
    confirmed = await model.confirmed { model.addAndSelect("a@icloud.com", expectedRevision: model.setupRevision) }
    require(confirmed && model.selectedAddress == "a@icloud.com", "The refreshed revision can be saved")
}

/// The same order as the composed app's reset hook: the app settings are only reset once HME is.
@MainActor
func exerciseResetOrder() async throws {
    let directory = try makeDirectory("reset-order"), gate = Gate()
    let disk = NativeHmeStore(directory: directory)
    _ = try disk.setEnabled(true, expectedRevision: disk.readPreferences().revision)
    _ = try disk.addAndSelect("a@icloud.com")
    let policies = NativePolicyStore(directory: directory)
    let worker = NativeStoreWorker(label: "test-reset-settings"), hmeWorker = NativeStoreWorker(label: "test-reset-hme")
    let model = NativeSettingsModel(store: policies, worker: worker)
    let hmeModel = HmeSettingsModel(store: NativeHmeStore(directory: directory, io: GatedHmeIO(gate: gate)), supported: true, worker: hmeWorker)
    model.reload()
    await worker.drain()
    await hmeWorker.drain()
    let added = await model.confirmed { model.addExcluded("https://bank.example.org", expectedRevision: model.snapshot?.revision) }
    require(added, "The fixture has an exclusion")
    let kept = try policies.readSnapshot()

    func resetApp() async -> Bool {
        guard await hmeModel.confirmed({ hmeModel.reset() }) else { return false }
        model.reset()
        await worker.drain()
        return true
    }

    gate.failsWrites = true
    var finished = await resetApp()
    require(!finished && hmeModel.resetFailed, "A failed first write is reported")
    require(try disk.readPreferences().enabled && disk.readCatalog().entries.count == 1, "HME is still on with its address")
    require(try policies.readSnapshot() == kept, "The exclusions of an HME that is still on are never wiped")
    hmeModel.reload()
    await hmeWorker.drain()
    require(hmeModel.resetFailed && hmeModel.enabled, "A reload does not hide the failed reset")

    gate.failsWrites = false
    finished = await resetApp()
    require(finished && !hmeModel.resetFailed && !hmeModel.enabled && hmeModel.entries.isEmpty, "A retry resets HME")
    require(try policies.readSnapshot().policy == .defaults, "Then the app settings are reset")
}

try await exerciseSettings()
try await exerciseHme()
try await exerciseHmeSetupSave()
try await exerciseResetOrder()
print("Native store worker checks passed")
