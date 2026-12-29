import Foundation

func require(_ condition: @autoclosure () throws -> Bool, _ message: String) {
    do { if try condition() { return } } catch {}
    FileHandle.standardError.write(Data((message + "\n").utf8)); exit(1)
}

/// The Node harness owns this directory, so fixtures are removed even after exit(1), a crash or a timeout.
let fixtureBase = ProcessInfo.processInfo.environment["IFAKERX_TEST_FIXTURE_ROOT"]
    .map { URL(fileURLWithPath: $0, isDirectory: true) } ?? FileManager.default.temporaryDirectory
let root = fixtureBase.appendingPathComponent(UUID().uuidString)
defer { try? FileManager.default.removeItem(at: root) }

@MainActor
func fixture(_ name: String) throws -> (NativeHmeStore, HmeSettingsModel) {
    let directory = root.appendingPathComponent(name)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let store = NativeHmeStore(directory: directory)
    let model = HmeSettingsModel(store: store, supported: true, worker: .immediate())
    model.setEnabled(true)
    require(model.canAddAddress && model.setupRevision != nil, "Fixture must allow a setup")
    return (store, model)
}

/// The same calls the sheet makes when the alert's confirm button is tapped.
@MainActor
func confirm(_ setup: inout HmeSetupState, _ model: HmeSettingsModel) -> Bool {
    guard let (address, revision) = setup.beginSave() else { return false }
    let saved = model.addAndSelect(address, expectedRevision: revision)
    setup.finishSave(saved: saved, canAdd: model.canAddAddress, revision: model.setupRevision)
    return saved
}

@MainActor
func exerciseSetup() throws {
    let (store, model) = try fixture("journey")
    let pinned = model.setupRevision!
    let empty = try store.readCatalog()
    var setup = HmeSetupState(revision: pinned)
    require(setup.candidate == nil && setup.attempt == 0 && !setup.confirming && setup.expectedRevision == pinned, "Setup starts waiting for an address")
    require(!setup.canUse(canAdd: true), "Use starts disabled")
    setup.requestUse(canAdd: true)
    require(!setup.confirming && setup.beginSave() == nil, "Nothing can be confirmed or saved without an address")

    setup.receive("first@icloud.com")
    require(setup.candidate == "first@icloud.com" && !setup.confirming && setup.attempt == 0, "Receiving an address only shows it")
    require(setup.canUse(canAdd: true) && !setup.canUse(canAdd: false), "Use follows the iCloud+ setting")
    setup.requestUse(canAdd: false)
    require(!setup.confirming, "Use is inert while adding is unavailable")
    var unpinned = HmeSetupState(revision: nil)
    unpinned.receive("first@icloud.com")
    unpinned.requestUse(canAdd: true)
    require(!unpinned.canUse(canAdd: true) && !unpinned.confirming && unpinned.beginSave() == nil, "Setup without a pinned revision cannot save")

    setup.requestUse(canAdd: true)
    require(setup.confirming && setup.candidate == "first@icloud.com", "Use asks for confirmation")
    require(try store.readCatalog() == empty, "Asking must not save")
    setup.dismissConfirmation()
    require(!setup.confirming && setup.candidate == "first@icloud.com" && setup.attempt == 0 && setup.expectedRevision == pinned, "Cancel keeps the address on screen")
    require(try store.readCatalog() == empty && model.selectedAddress == nil, "Cancel must not save")

    setup.requestUse(canAdd: true)
    setup.restart(revision: model.setupRevision)
    require(setup.candidate == nil && !setup.confirming && setup.attempt == 1 && !setup.canUse(canAdd: true), "Choose again clears the address and recreates the receiver")
    require(try store.readCatalog() == empty, "Choose again must not save")

    setup.receive("second@icloud.com")
    setup.requestUse(canAdd: true)
    require(confirm(&setup, model), "Confirm saves")
    require(!setup.confirming && setup.attempt == 1, "A successful save does not restart the setup")
    let saved = try store.readCatalog()
    require(saved.selectedAddress == "second@icloud.com" && saved.entries.count == 1 && model.selectedAddress == "second@icloud.com", "Only the confirmed address is stored")

    var dismissedFirst = HmeSetupState(revision: model.setupRevision)
    dismissedFirst.receive("third@icloud.com")
    dismissedFirst.requestUse(canAdd: true)
    dismissedFirst.dismissConfirmation()
    require(confirm(&dismissedFirst, model) && model.selectedAddress == "third@icloud.com", "Confirm still saves when the alert is dismissed before its action runs")
}

@MainActor
func exerciseConflict(reloadBeforeConfirm: Bool) throws {
    let (store, model) = try fixture("conflict-\(reloadBeforeConfirm)")
    let pinned = model.setupRevision!
    var setup = HmeSetupState(revision: pinned)
    setup.receive("mine@icloud.com")
    setup.requestUse(canAdd: true)
    let newer = try store.replaceSelectedAddress("newer@icloud.com", expectedRevision: pinned.catalog)
    if reloadBeforeConfirm { model.reload() }
    require(setup.expectedRevision == pinned, "A background change must not move an open setup")
    require(!confirm(&setup, model), "A changed catalog refuses the save")
    require(try store.readCatalog() == newer, "A refused save keeps the newer address")
    require(model.catalogErrorCode == "settings-changed", "The conflict is reported")
    require(setup.candidate == nil && !setup.confirming && setup.attempt == 1 && setup.expectedRevision?.catalog == newer.revision, "A conflict restarts on the current revision")
    setup.receive("mine@icloud.com")
    setup.requestUse(canAdd: true)
    require(confirm(&setup, model) && model.selectedAddress == "mine@icloud.com" && model.catalogErrorCode == nil, "The next explicit confirmation succeeds")
}

@MainActor
func exerciseUnavailable() throws {
    let (store, model) = try fixture("unavailable")
    let pinned = model.setupRevision!
    let before = try store.readCatalog()
    var setup = HmeSetupState(revision: pinned)
    setup.receive("blocked@icloud.com")
    setup.requestUse(canAdd: true)
    setup.availabilityChanged(canAdd: true)
    require(setup.confirming, "Unrelated changes keep the confirmation open")
    model.setEnabled(false)
    require(!model.canAddAddress, "Fixture turns adding off")
    setup.availabilityChanged(canAdd: model.canAddAddress)
    require(!setup.confirming && setup.candidate == "blocked@icloud.com" && !setup.canUse(canAdd: model.canAddAddress), "Turning adding off closes the confirmation")
    require(!confirm(&setup, model), "A late confirm cannot save while adding is off")
    require(setup.candidate == "blocked@icloud.com" && setup.attempt == 0 && setup.expectedRevision == pinned, "A voided confirmation leaves the setup as it was")
    require(try store.readCatalog() == before, "Nothing is stored while adding is off")

    // The button can be tapped before the view reports that adding went off.
    model.setEnabled(true)
    setup.requestUse(canAdd: model.canAddAddress)
    model.setEnabled(false)
    require(!confirm(&setup, model), "The model refuses a save while adding is off")
    require(setup.candidate == nil && setup.attempt == 0 && setup.expectedRevision == pinned, "A refused save drops the address without requesting the keyboard again")
    require(try store.readCatalog() == before, "A refused save stores nothing")
}

@MainActor
func exerciseAvailabilityRestored() throws {
    let (store, model) = try fixture("restored")
    let before = try store.readCatalog()
    var setup = HmeSetupState(revision: model.setupRevision)
    setup.receive("later@icloud.com")
    setup.requestUse(canAdd: true)
    setup.availabilityChanged(canAdd: false)
    setup.availabilityChanged(canAdd: true)
    require(!setup.confirming && setup.candidate == "later@icloud.com", "Restoring availability does not reopen the confirmation")
    require(setup.beginSave() == nil, "A confirmation asked before adding went off never comes back")
    require(try store.readCatalog() == before, "Restoring availability stores nothing")
    setup.requestUse(canAdd: true)
    require(confirm(&setup, model) && model.selectedAddress == "later@icloud.com", "A new confirmation saves")
}

@MainActor
func exerciseReplacement() throws {
    let (store, model) = try fixture("replacement")
    let pinned = model.setupRevision!
    let before = try store.readCatalog()
    var setup = HmeSetupState(revision: pinned)
    setup.receive("shown@icloud.com")
    setup.requestUse(canAdd: true)
    setup.receive("shown@icloud.com")
    require(setup.confirming, "Receiving the same address again keeps its confirmation open")

    setup.receive("replacement@icloud.com")
    require(!setup.confirming && setup.candidate == "replacement@icloud.com", "A replacement closes the confirmation")
    require(setup.beginSave() == nil && !confirm(&setup, model), "An unconfirmed replacement is never saved")
    require(setup.candidate == "replacement@icloud.com" && setup.attempt == 0 && setup.expectedRevision == pinned, "A stale confirm leaves the replacement on screen")
    require(try store.readCatalog() == before, "A stale confirm stores nothing")

    setup.requestUse(canAdd: true)
    require(confirm(&setup, model) && model.selectedAddress == "replacement@icloud.com", "The replacement saves after its own confirmation")

    var cancelled = HmeSetupState(revision: model.setupRevision)
    cancelled.receive("shown@icloud.com")
    cancelled.requestUse(canAdd: true)
    cancelled.dismissConfirmation()
    cancelled.receive("replacement@icloud.com")
    require(cancelled.beginSave() == nil, "A confirmation cancelled earlier never covers a replacement")
}

/// Another writer turns HME off without touching the catalog, so only the preferences revision can tell.
@MainActor
func exerciseExternalDisable() throws {
    let (store, model) = try fixture("external-disable")
    let directory = root.appendingPathComponent("external-disable")
    let writer = NativeHmeStore(directory: directory)
    let file = directory.appendingPathComponent("hme-catalog.v1.json")
    let before = try Data(contentsOf: file)
    var setup = HmeSetupState(revision: model.setupRevision)
    setup.receive("stale@icloud.com")
    setup.requestUse(canAdd: model.canAddAddress)
    _ = try writer.setEnabled(false, expectedRevision: writer.readPreferences().revision)
    require(model.canAddAddress, "The first model has not seen the change yet")
    require(!confirm(&setup, model), "A setup opened before OFF cannot save")
    require(model.catalogErrorCode == "settings-changed", "The refusal is reported")
    require(try Data(contentsOf: file) == before, "A refused save leaves the catalog file byte for byte")
    require(!model.enabled && !model.canAddAddress && setup.candidate == nil, "The refusal refreshes the switch and drops the address")

    _ = try writer.setEnabled(true, expectedRevision: writer.readPreferences().revision)
    model.reload()
    var fresh = HmeSetupState(revision: model.setupRevision)
    fresh.receive("fresh@icloud.com")
    fresh.requestUse(canAdd: model.canAddAddress)
    require(confirm(&fresh, model) && model.catalogErrorCode == nil, "A fresh setup after ON succeeds")
    require(try store.readCatalog().selectedAddress == "fresh@icloud.com", "The fresh address is stored")

    // OFF and ON again before the model reloads: one refusal, then the refreshed revision must work.
    let kept = try Data(contentsOf: file)
    var crossed = HmeSetupState(revision: model.setupRevision)
    crossed.receive("crossed@icloud.com")
    crossed.requestUse(canAdd: model.canAddAddress)
    let off = try writer.setEnabled(false, expectedRevision: writer.readPreferences().revision)
    _ = try writer.setEnabled(true, expectedRevision: off.revision)
    require(!confirm(&crossed, model) && model.catalogErrorCode == "settings-changed", "A toggle cycle voids the open setup")
    require(try Data(contentsOf: file) == kept, "A voided setup stores nothing")
    require(model.canAddAddress && crossed.candidate == nil && crossed.attempt == 1, "The setup restarts on the current settings")
    crossed.receive("crossed@icloud.com")
    crossed.requestUse(canAdd: model.canAddAddress)
    require(confirm(&crossed, model) && model.selectedAddress == "crossed@icloud.com", "The next explicit confirmation succeeds")
}

/// A reload after an external OFF and ON again must not let the open setup adopt the new settings revision.
@MainActor
func exerciseToggleCycleThenReload() throws {
    let (store, model) = try fixture("toggle-reload")
    let directory = root.appendingPathComponent("toggle-reload")
    let writer = NativeHmeStore(directory: directory)
    let file = directory.appendingPathComponent("hme-catalog.v1.json")
    let before = try Data(contentsOf: file)
    let pinned = model.setupRevision!
    var setup = HmeSetupState(revision: pinned)
    setup.receive("cycled@icloud.com")
    setup.requestUse(canAdd: model.canAddAddress)
    let off = try writer.setEnabled(false, expectedRevision: writer.readPreferences().revision)
    _ = try writer.setEnabled(true, expectedRevision: off.revision)
    model.reload()
    require(model.canAddAddress && model.setupRevision?.catalog == pinned.catalog && model.setupRevision?.preferences != pinned.preferences, "Only the settings revision moved")
    require(setup.expectedRevision == pinned, "A reload must not move an open setup")
    require(!confirm(&setup, model), "A setup from before the toggle cycle cannot save after a reload")
    require(model.catalogErrorCode == "settings-changed", "The toggle cycle is reported")
    require(try Data(contentsOf: file) == before, "The refused save leaves the catalog file byte for byte")
    require(setup.candidate == nil && !setup.confirming && setup.attempt == 1 && setup.expectedRevision == model.setupRevision, "The setup restarts on fresh revisions")
    setup.receive("cycled@icloud.com")
    setup.requestUse(canAdd: model.canAddAddress)
    require(confirm(&setup, model) && model.catalogErrorCode == nil, "A confirmation on fresh revisions saves")
    require(try store.readCatalog().selectedAddress == "cycled@icloud.com", "The confirmed address is stored")
}

try MainActor.assumeIsolated {
    try exerciseSetup()
    try exerciseConflict(reloadBeforeConfirm: false)
    try exerciseConflict(reloadBeforeConfirm: true)
    try exerciseUnavailable()
    try exerciseAvailabilityRestored()
    try exerciseReplacement()
    try exerciseExternalDisable()
    try exerciseToggleCycleThenReload()
}

print("Native HME setup checks passed")
