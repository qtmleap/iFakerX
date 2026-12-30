import Foundation

func requireModel(_ condition: Bool, _ message: String) {
    if !condition {
        FileHandle.standardError.write(Data((message + "\n").utf8))
        exit(1)
    }
}

struct PendingRemovalFailure: NativePolicyFileIO {
    private let real = NativePolicySystemIO()
    func read(_ url: URL) throws -> Data? { try real.read(url) }
    func writeAtomically(_ data: Data, to url: URL) throws { try real.writeAtomically(data, to: url) }
    func remove(_ url: URL) throws { throw NativePolicyError("native-unavailable") }
}

@MainActor
func exerciseNativeModel() throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: directory) }
    let store = NativePolicyStore(directory: directory)
    let model = NativeSettingsModel(store: store, worker: .immediate())
    model.reload()
    requireModel(model.canEdit && !model.isMissing && model.errorCode == nil && model.pending == nil, "First launch must initialize ready defaults without any consent")
    let initial = try store.readSnapshot()
    let autosaveDirectory = directory.appendingPathComponent("autosave")
    try FileManager.default.createDirectory(at: autosaveDirectory, withIntermediateDirectories: true)
    let autosaveStore = NativePolicyStore(directory: autosaveDirectory)
    let autosaveModel = NativeSettingsModel(store: autosaveStore, worker: .immediate())
    autosaveModel.reload()
    let beforeAutosave = autosaveModel.snapshot!
    autosaveModel.reload()
    requireModel(autosaveModel.snapshot == beforeAutosave, "Opening or reloading defaults must not write")
    requireModel(autosaveModel.updateDefaults { $0.nameStyle = "neutral" }, "First immediate edit saves")
    let firstAutosave = autosaveModel.snapshot!
    requireModel(firstAutosave.revision != beforeAutosave.revision, "Autosave advances the revision")
    requireModel(autosaveModel.updateDefaults { $0.fillTel = true }, "Consecutive immediate edit uses current revision")
    requireModel(autosaveModel.snapshot?.policy.effectiveDefaultBehavior.nameStyle == "neutral", "Consecutive edits preserve fields")
    let beforeInvalid = autosaveModel.snapshot!
    requireModel(!autosaveModel.updateDefaults { $0.passwordPolicy = NativePasswordPolicy(digits: false, lowercase: false, uppercase: false, symbols: false) }, "Last password class cannot be disabled")
    requireModel(autosaveModel.snapshot == beforeInvalid && autosaveModel.errorCode == nil, "Invalid selection neither writes nor disables the editor")
    for length in [7, 129] {
        requireModel(!autosaveModel.updateDefaults { $0.passwordPolicy = NativePasswordPolicy(length: length) }, "Invalid length cannot autosave")
    }
    for length in [8, 128, 32] {
        requireModel(autosaveModel.updateDefaults { $0.passwordPolicy = NativePasswordPolicy(length: length, symbols: false) }, "Valid length autosaves")
    }
    requireModel(!autosaveModel.updateDefaults { $0.mode = "auto" }, "Automatic filling without confirmation cannot autosave")
    requireModel(autosaveModel.canEdit, "Rejected automatic mode leaves editor usable")
    requireModel(autosaveModel.updateDefaults { $0.mode = "auto"; $0.autoApproved = true }, "Approval saves automatic mode atomically")
    requireModel(autosaveModel.updateDefaults { $0.mode = "confirm"; $0.autoApproved = false }, "Confirm mode clears approval atomically")
    let beforeConcurrent = autosaveModel.snapshot!
    var concurrentDefaults = beforeConcurrent.policy
    concurrentDefaults.defaultBehavior?.nameStyle = "female"
    let concurrentDefaultsSnapshot = try autosaveStore.savePolicy(concurrentDefaults, expectedRevision: beforeConcurrent.revision)
    requireModel(!autosaveModel.updateDefaults { $0.nameStyle = "male" }, "Concurrent change must reject stale autosave")
    requireModel(autosaveModel.snapshot == beforeConcurrent, "Failed autosave leaves visible snapshot unchanged")
    try requireModel(autosaveStore.readSnapshot() == concurrentDefaultsSnapshot, "Failed autosave never overwrites peer")
    autosaveModel.reload()
    requireModel(autosaveModel.snapshot == concurrentDefaultsSnapshot, "Reload adopts authoritative defaults")
    requireModel(initial.policy == .defaults && initial.policy.scopeConfirmed && initial.revision == model.snapshot?.revision, "First launch persists confirmed-wire defaults")
    let retiredDirectory = directory.appendingPathComponent("retired-trigger")
    try FileManager.default.createDirectory(at: retiredDirectory, withIntermediateDirectories: true)
    let retiredStore = NativePolicyStore(directory: retiredDirectory)
    let retiredModel = NativeSettingsModel(store: retiredStore, worker: .immediate())
    retiredModel.reload()
    var retiredPolicy = retiredModel.snapshot!.policy
    var retiredSite = NativeSiteOverride(origin: "https://legacy.example.org", trigger: "manual")
    retiredPolicy.siteOverrides = [retiredSite]
    let retiredSnapshot = try retiredStore.savePolicy(retiredPolicy, expectedRevision: retiredModel.snapshot!.revision)
    retiredModel.reload()
    requireModel(retiredModel.snapshot?.policy.siteOverrides.first?.trigger == "manual", "Loading retired settings must never enable automatic prompting")
    requireModel(retiredModel.addExcluded("https://excluded.example.org", expectedRevision: retiredSnapshot.revision), "Unrelated edits remain available with retired settings")
    let preservedSnapshot = try retiredStore.readSnapshot()
    requireModel(preservedSnapshot.policy.siteOverrides.first?.trigger == "manual", "Unrelated saves must leave retired settings inert")
    requireModel(!retiredModel.saveSite(retiredSite, originalOrigin: retiredSite.origin, expectedRevision: preservedSnapshot.revision), "Editor must reject the retired manual choice")
    try requireModel(retiredStore.readSnapshot().revision == preservedSnapshot.revision, "Rejecting retired trigger must not write settings")
    retiredModel.reload()
    retiredSite.trigger = "focus"
    requireModel(retiredModel.saveSite(retiredSite, originalOrigin: retiredSite.origin, expectedRevision: preservedSnapshot.revision), "Explicitly choosing a supported trigger must save")
    try requireModel(retiredStore.readSnapshot().policy.siteOverrides.first == retiredSite, "Explicit trigger selection preserves the other settings")
    model.reload()
    requireModel(model.snapshot?.revision == initial.revision, "Relaunch keeps the initialized revision")
    requireModel(model.addExcluded("https://EXAMPLE.org/path", expectedRevision: initial.revision), "Origin editor must normalize input")
    try requireModel(store.readSnapshot().policy.excludedOrigins == ["https://example.org"], "Excluded site must persist as exact canonical origin")
    let reviewed = model.snapshot!
    var concurrent = reviewed.policy
    concurrent.excludedOrigins.append("https://concurrent.example")
    let peer = try store.savePolicy(concurrent, expectedRevision: reviewed.revision)
    requireModel(!model.addExcluded("https://stale.example", expectedRevision: reviewed.revision), "A stale editor must fail CAS")
    requireModel(model.errorCode == "stale-settings", "CAS conflict must have a user-visible fixed error")
    try requireModel(store.readSnapshot().revision == peer.revision, "Failed editor must not overwrite a concurrent save")
    model.reload()
    requireModel(model.errorCode == nil && model.snapshot?.revision == peer.revision, "Reload must load the authoritative current revision")
    requireModel(!model.addExcluded("http://unsafe.example", expectedRevision: peer.revision), "Non-HTTPS sites must fail validation")
    try requireModel(store.readSnapshot().revision == peer.revision, "Invalid URL must not save")
    model.reload()
    var site = NativeSiteOverride(origin: "https://signup.example.org")
    site.mode = "auto"
    requireModel(!model.saveSite(site, originalOrigin: nil, expectedRevision: peer.revision), "Automatic filling must require consent")
    site.autoApproved = true
    site.nameStyle = "female"
    site.fillTel = true
    requireModel(model.saveSite(site, originalOrigin: nil, expectedRevision: peer.revision), "Explicit site opt-ins must save")
    let saved = try store.readSnapshot()
    requireModel(saved.policy.siteOverrides.first?.nameStyle == "female", "Name style must persist")
    requireModel(saved.policy.siteOverrides.first?.fillTel == true && saved.policy.siteOverrides.first?.fillPassword == false, "Independent opt-ins must remain independent")
    let relaunched = NativeSettingsModel(store: NativePolicyStore(directory: directory), worker: .immediate())
    relaunched.reload()
    requireModel(relaunched.snapshot?.policy == saved.policy, "Relaunch must read the same shared document")
    requireModel(relaunched.removeSite(site.origin, expectedRevision: saved.revision), "Site deletion must save")
    try requireModel(store.readSnapshot().policy.siteOverrides.isEmpty, "Site deletion must survive a readback")
    requireModel(relaunched.removeExcluded("https://example.org", expectedRevision: relaunched.snapshot?.revision), "Excluded deletion must save")
    try requireModel(store.readSnapshot().policy.excludedOrigins == ["https://concurrent.example"], "Deleting one excluded site must preserve others")
    requireModel(relaunched.reset(), "Explicit reset must persist ready defaults")
    requireModel(relaunched.canEdit && relaunched.snapshot?.policy == .defaults, "Reset restores editable defaults, never a confirmation gate")
    var legacy = NativePolicy.defaults
    legacy.scopeConfirmed = false
    legacy.excludedOrigins = ["https://old.example.org"]
    legacy.siteOverrides = [site]
    let legacyDirectory = directory.appendingPathComponent("legacy")
    try FileManager.default.createDirectory(at: legacyDirectory, withIntermediateDirectories: true)
    let legacyStore = NativePolicyStore(directory: legacyDirectory)
    let oldFalse = NativePolicySnapshot(revision: UUID().uuidString, policy: legacy)
    try JSONEncoder().encode(oldFalse).write(to: legacyDirectory.appendingPathComponent("settings.v1.json"))
    let oldCandidate = try legacyStore.stageImport(legacy, sourceProfile: "default")
    let legacyModel = NativeSettingsModel(store: legacyStore, worker: .immediate())
    legacyModel.reload()
    requireModel(legacyModel.pending?.candidateId == oldCandidate.candidateId && legacyModel.snapshot == nil && !legacyModel.canEdit && legacyModel.errorCode == nil, "Legacy pending pauses editing and exposes the real candidate")
    requireModel(legacyModel.legacyRevision == oldFalse.revision, "Adoption is pinned to the observed old revision")
    requireModel(FileManager.default.fileExists(atPath: legacyDirectory.appendingPathComponent("pending-migration.json").path), "Reload never deletes a pending candidate")
    try legacyStore.discardPending(candidateId: oldCandidate.candidateId)
    legacy.excludedOrigins = ["https://replacement.example.org"]
    _ = try legacyStore.stageImport(legacy, sourceProfile: "default")
    requireModel(!legacyModel.adopt(oldCandidate, expectedRevision: legacyModel.legacyRevision), "A replaced candidate must not be adopted")
    requireModel(legacyModel.errorCode == "migration-stale", "Candidate replacement must be shown as a fixed stale error")
    legacyModel.reload()
    let currentCandidate = legacyModel.pending!
    requireModel(legacyModel.adopt(currentCandidate, expectedRevision: legacyModel.legacyRevision), "Explicit adoption must adopt the pinned current proposal")
    let adopted = try legacyStore.readSnapshot()
    requireModel(adopted.policy.scopeConfirmed && legacyModel.snapshot?.revision == adopted.revision && legacyModel.canEdit, "Explicit adoption yields a ready store independent of imported approval")
    requireModel(adopted.policy.siteOverrides.first?.mode == "confirm", "Import must reset automatic filling")
    requireModel(adopted.policy.siteOverrides.first?.autoApproved == false, "Import cannot inherit automatic consent")
    requireModel(adopted.policy.siteOverrides.first?.fillTel == false && adopted.policy.siteOverrides.first?.fillPassword == false, "Import cannot inherit sensitive opt-ins")
    requireModel(adopted.migrationReceipt?.candidateId == currentCandidate.candidateId, "Adoption must persist the reviewed receipt")
    let unavailable = NativeSettingsModel(store: NativePolicyStore(directory: nil), worker: .immediate())
    unavailable.reload()
    requireModel(unavailable.snapshot == nil && unavailable.errorCode == "native-unavailable" && !unavailable.canEdit, "Unavailable group must never fall back to a private policy")
    let lostDirectory = directory.appendingPathComponent("lost")
    try FileManager.default.createDirectory(at: lostDirectory, withIntermediateDirectories: true)
    let lostModel = NativeSettingsModel(store: NativePolicyStore(directory: lostDirectory), worker: .immediate())
    lostModel.reload()
    requireModel(lostModel.canEdit, "Lost-file fixture starts initialized")
    try FileManager.default.removeItem(at: lostDirectory.appendingPathComponent("settings.v1.json"))
    lostModel.reload()
    requireModel(lostModel.isMissing && lostModel.snapshot == nil && !lostModel.canEdit, "Lost settings must not become enabled empty defaults")
    requireModel(lostModel.reset() && lostModel.canEdit && !lostModel.isMissing, "Explicit reset recovers lost settings")
    let corruptDirectory = directory.appendingPathComponent("corrupt")
    try FileManager.default.createDirectory(at: corruptDirectory, withIntermediateDirectories: true)
    try Data("garbage".utf8).write(to: corruptDirectory.appendingPathComponent("settings.v1.json"))
    let corruptModel = NativeSettingsModel(store: NativePolicyStore(directory: corruptDirectory), worker: .immediate())
    corruptModel.reload()
    requireModel(corruptModel.errorCode == "native-invalid-settings" && !corruptModel.canEdit, "Corrupt settings stay closed")
    let falseDirectory = directory.appendingPathComponent("false")
    try FileManager.default.createDirectory(at: falseDirectory, withIntermediateDirectories: true)
    var falsePolicy = NativePolicy.defaults
    falsePolicy.scopeConfirmed = false
    falsePolicy.excludedOrigins = ["https://blocked.example.org"]
    var risky = NativeSiteOverride(origin: "https://shop.example.org", trigger: "load", mode: "auto", autoApproved: true, fillPassword: true, fillTel: true, nameStyle: "female")
    risky.fillTel = true
    falsePolicy.siteOverrides = [risky]
    try JSONEncoder().encode(NativePolicySnapshot(revision: UUID().uuidString, policy: falsePolicy)).write(to: falseDirectory.appendingPathComponent("settings.v1.json"))
    let falseModel = NativeSettingsModel(store: NativePolicyStore(directory: falseDirectory), worker: .immediate())
    falseModel.reload()
    let safe = falseModel.snapshot?.policy.siteOverrides.first
    requireModel(falseModel.canEdit && falseModel.snapshot?.policy.excludedOrigins == ["https://blocked.example.org"], "Old false policy is editable and keeps exclusions")
    requireModel(safe?.mode == "confirm" && safe?.autoApproved == false && safe?.fillPassword == false && safe?.fillTel == false && safe?.trigger == "load" && safe?.nameStyle == "female", "Old false opt-ins are cleared, trigger and name kept")
    let cleanupDirectory = directory.appendingPathComponent("cleanup-failure")
    try FileManager.default.createDirectory(at: cleanupDirectory, withIntermediateDirectories: true)
    let cleanupStore = NativePolicyStore(directory: cleanupDirectory, io: PendingRemovalFailure())
    let cleanupCandidate = try cleanupStore.stageImport(legacy, sourceProfile: "default")
    let cleanupModel = NativeSettingsModel(store: cleanupStore, worker: .immediate())
    cleanupModel.reload()
    requireModel(cleanupModel.snapshot == nil && cleanupModel.pending?.candidateId == cleanupCandidate.candidateId, "Pending beside an absent store pauses without deleting")
    requireModel(cleanupModel.adopt(cleanupCandidate, expectedRevision: nil), "Explicit adoption commits even when pending cleanup fails")
    requireModel(cleanupModel.canEdit && cleanupModel.errorCode == nil && cleanupModel.pending == nil, "Committed settings report no false failure; the leftover is hidden by its import receipt")
    try requireModel(NativePolicyStore(directory: cleanupDirectory).readSnapshot().migrationReceipt?.kind == "imported", "The authoritative active file must survive cleanup failure")
    requireModel(FileManager.default.fileExists(atPath: cleanupDirectory.appendingPathComponent("pending-migration.json").path), "The leftover candidate stays on disk until explicitly discarded")
    let defaultsDirectory = directory.appendingPathComponent("defaults")
    try FileManager.default.createDirectory(at: defaultsDirectory, withIntermediateDirectories: true)
    let defaultsStore = NativePolicyStore(directory: defaultsDirectory)
    let defaultsModel = NativeSettingsModel(store: defaultsStore, worker: .immediate())
    defaultsModel.reload()
    let defaultsBase = defaultsModel.snapshot!
    requireModel(defaultsBase.policy.defaultBehavior == nil && defaultsBase.policy.effectiveDefaultBehavior == NativeBehavior.builtIn, "Fresh settings resolve to load + confirm without saving defaults")
    requireModel(defaultsModel.newSiteOverride(origin: "").nameStyle == "any" && defaultsModel.newSiteOverride(origin: "") == NativeSiteOverride(origin: ""), "A new override seeds the built-in defaults")
    let keepOverride = NativeSiteOverride(origin: "https://keep.example.org", trigger: "focus", nameStyle: "male")
    requireModel(defaultsModel.saveSite(keepOverride, originalOrigin: nil, expectedRevision: defaultsBase.revision), "Existing override saves")
    let withOverride = defaultsModel.snapshot!
    var chosen = NativeBehavior(trigger: "focus", mode: "auto", autoApproved: false, fillPassword: true, fillTel: false, nameStyle: "female")
    requireModel(!defaultsModel.saveDefaults(chosen, expectedRevision: withOverride.revision), "Global automatic filling needs explicit consent")
    try requireModel(defaultsStore.readSnapshot().revision == withOverride.revision, "A rejected default save does not write")
    var manual = chosen
    manual.mode = "confirm"
    manual.trigger = "manual"
    requireModel(!defaultsModel.saveDefaults(manual, expectedRevision: withOverride.revision), "Manual timing is not selectable for defaults")
    chosen.autoApproved = true
    requireModel(defaultsModel.saveDefaults(chosen, expectedRevision: withOverride.revision), "Explicit global automatic defaults save through the existing CAS")
    let afterDefaults = try defaultsStore.readSnapshot()
    requireModel(afterDefaults.policy.defaultBehavior == chosen && defaultsModel.snapshot?.revision == afterDefaults.revision && defaultsModel.reloadNeeded, "Saved defaults persist and request a page reload")
    requireModel(defaultsModel.showsReloadNotice, "A save shows the reload notice")
    defaultsModel.dismissReloadNotice()
    requireModel(!defaultsModel.reloadNeeded && !defaultsModel.showsReloadNotice && defaultsModel.canEdit && defaultsModel.snapshot == afterDefaults, "Dismissing the notice changes nothing else")
    defaultsModel.reload()
    requireModel(!defaultsModel.reloadNeeded, "A reload does not bring a dismissed notice back")
    requireModel(afterDefaults.policy.siteOverrides == [keepOverride] && afterDefaults.policy.excludedOrigins == withOverride.policy.excludedOrigins, "Saving defaults never rewrites existing overrides or exclusions")
    let seeded = defaultsModel.newSiteOverride(origin: "")
    requireModel(seeded.trigger == "focus" && seeded.mode == "auto" && seeded.autoApproved && seeded.fillPassword && !seeded.fillTel && seeded.nameStyle == "female" && seeded.origin == "", "A new override seeds the current effective defaults")
    var stale = chosen
    stale.nameStyle = "neutral"
    stale.fillTel = true
    requireModel(!defaultsModel.saveDefaults(stale, expectedRevision: withOverride.revision), "A stale default editor fails CAS")
    let afterStaleDefaults = try defaultsStore.readSnapshot()
    requireModel(defaultsModel.errorCode == "stale-settings" && afterStaleDefaults.revision == afterDefaults.revision && afterStaleDefaults.policy.defaultBehavior == chosen, "A stale save leaves stored defaults untouched")
    defaultsModel.reload()
    requireModel(defaultsModel.saveDefaults(NativeBehavior.builtIn, expectedRevision: defaultsModel.snapshot?.revision), "Choosing the built-in values still saves an explicit record")
    try requireModel(defaultsStore.readSnapshot().policy.defaultBehavior == NativeBehavior.builtIn, "Explicit built-in defaults stay present")
    requireModel(defaultsModel.removeSite(keepOverride.origin, expectedRevision: defaultsModel.snapshot?.revision) && defaultsModel.snapshot?.policy.effectiveDefaultBehavior == NativeBehavior.builtIn, "Removing an override exposes the current defaults")
    let guardedDirectory = directory.appendingPathComponent("defaults-guard")
    try FileManager.default.createDirectory(at: guardedDirectory, withIntermediateDirectories: true)
    let guardedModel = NativeSettingsModel(store: NativePolicyStore(directory: guardedDirectory), worker: .immediate())
    requireModel(!guardedModel.saveDefaults(.builtIn, expectedRevision: nil) && guardedModel.errorCode == "native-settings-absent", "Defaults cannot be saved without a loaded policy")
    print("Native settings model passed")
}

@MainActor
func exerciseInputErrors() throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: directory) }
    let store = NativePolicyStore(directory: directory)
    let model = NativeSettingsModel(store: store, worker: .immediate())
    model.reload()
    requireModel(model.addExcluded("https://kept.example.org", expectedRevision: model.snapshot?.revision), "Input fixture saves one site")
    let loaded = model.snapshot!
    let rejected = [("http://unsafe.example", "invalid-origin"), ("not a url", "invalid-origin"), ("https://localhost", "invalid-origin"),
                    ("https://KEPT.example.org/path", "duplicate-origin")]
    for (input, code) in rejected {
        requireModel(!model.addExcluded(input, expectedRevision: loaded.revision), "Rejected entry must not save: " + input)
        requireModel(model.inputErrorCode == code && model.errorCode == nil, "Rejected entry reports an input error: " + input)
        requireModel(model.canEdit && model.snapshot == loaded, "Rejected entry keeps the loaded list editable: " + input)
        try requireModel(store.readSnapshot() == loaded, "Rejected entry must not write: " + input)
    }
    requireModel(model.addExcluded("https://corrected.example.org", expectedRevision: loaded.revision), "A corrected entry saves without a reload")
    requireModel(model.inputErrorCode == nil && model.canEdit, "A saved correction clears the input error")
    try requireModel(store.readSnapshot().policy.excludedOrigins == ["https://kept.example.org", "https://corrected.example.org"], "Existing entries survive the correction")
    _ = model.addExcluded("invalid", expectedRevision: model.snapshot?.revision)
    requireModel(model.removeExcluded("https://corrected.example.org", expectedRevision: model.snapshot?.revision), "Other edits stay available after a rejected entry")
    model.clearInputError()
    requireModel(model.inputErrorCode == nil, "A reopened editor starts without the previous error")

    let site = NativeSiteOverride(origin: "https://site.example.org")
    requireModel(model.saveSite(site, originalOrigin: nil, expectedRevision: model.snapshot?.revision), "Input fixture saves one override")
    let withSite = model.snapshot!
    for (origin, code) in [("http://site.example.org", "invalid-origin"), ("https://site.example.org/again", "duplicate-origin")] {
        requireModel(!model.saveSite(NativeSiteOverride(origin: origin), originalOrigin: nil, expectedRevision: withSite.revision), "Rejected override must not save: " + origin)
        requireModel(model.inputErrorCode == code && model.canEdit && model.snapshot == withSite, "Rejected override keeps the list editable: " + origin)
    }
    requireModel(model.saveSite(NativeSiteOverride(origin: "https://other.example.org"), originalOrigin: nil, expectedRevision: withSite.revision), "A corrected override saves without a reload")

    var full = model.snapshot!.policy
    full.excludedOrigins = (0 ..< 100).map { "https://site\($0).example.org" }
    _ = try store.savePolicy(full, expectedRevision: model.snapshot!.revision)
    model.reload()
    requireModel(!model.addExcluded("https://overflow.example.org", expectedRevision: model.snapshot?.revision), "The entry limit is enforced")
    requireModel(model.inputErrorCode == "site-limit" && model.canEdit && model.snapshot?.policy.excludedOrigins.count == 100, "Reaching the limit keeps the list editable")
    model.reload()
    requireModel(model.inputErrorCode == nil, "Reload clears the input error")

    let stale = model.snapshot!.revision
    requireModel(model.removeExcluded("https://site0.example.org", expectedRevision: stale), "Make room for a conflicting save")
    requireModel(!model.addExcluded("https://late.example.org", expectedRevision: stale), "A stale revision is refused")
    requireModel(model.errorCode == "stale-settings" && model.inputErrorCode == nil && !model.canEdit, "A store conflict still stops editing")
    requireModel(model.settingsState == .reloadNeeded, "A conflict leaves the stored settings in use")
    requireModel(model.reloadNeeded && !model.showsReloadNotice, "A store failure outranks the reload notice")
    requireModel(!model.addExcluded("invalid", expectedRevision: stale) && model.errorCode == "stale-settings" && !model.canEdit, "An input error never hides a store failure")
    model.reload()
    requireModel(model.showsReloadNotice, "Recovering brings the pending reload notice back")
    model.dismissReloadNotice()
    requireModel(model.removeExcluded("https://site1.example.org", expectedRevision: model.snapshot?.revision) && model.showsReloadNotice, "The next save shows a dismissed notice again")
    try Data("garbage".utf8).write(to: directory.appendingPathComponent("settings.v1.json"))
    requireModel(!model.addExcluded("https://late.example.org", expectedRevision: model.snapshot?.revision), "A corrupt store refuses the save")
    requireModel(model.errorCode != nil && model.inputErrorCode == nil && !model.canEdit, "A corrupt store still stops editing")
    model.reload()
    requireModel(model.errorCode == "native-invalid-settings" && model.inputErrorCode == nil && !model.canEdit, "Reloading a corrupt store reports it as a store failure")
    requireModel(model.settingsState == .unavailable, "Only an unreadable store is reported as unavailable")
    let lock = open(directory.appendingPathComponent("settings.lock").path, O_RDWR)
    requireModel(lock >= 0 && flock(lock, LOCK_EX | LOCK_NB) == 0, "Fixture holds the store lock")
    model.reload()
    requireModel(model.errorCode == "native-busy" && model.snapshot == nil && model.settingsState == .reloadNeeded, "A busy store is not reported as unavailable")
    close(lock)
    print("Native settings input errors passed")
}

@MainActor
func exerciseOriginApproval() throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: directory) }
    let store = NativePolicyStore(directory: directory)
    let model = NativeSettingsModel(store: store, worker: .immediate())
    model.reload()
    let old = "https://old.example.org"
    let new = "https://new.example.org"
    let auto = NativeSiteOverride(origin: old, mode: "auto", autoApproved: true)
    requireModel(model.saveSite(auto, originalOrigin: nil, expectedRevision: model.snapshot?.revision, approvedOrigin: old), "An approved new site saves")
    requireModel(model.saveSite(NativeSiteOverride(origin: "https://taken.example.org"), originalOrigin: nil, expectedRevision: model.snapshot?.revision), "Approval fixture saves a second site")
    let loaded = model.snapshot!
    func edited(_ origin: String, mode: String = "auto") -> NativeSiteOverride { NativeSiteOverride(origin: origin, mode: mode, autoApproved: true) }
    func refuses(_ origin: String, from original: String?, approved: String?, code: String = NativeSettingsModel.approvalNeededCode, _ message: String) throws {
        requireModel(!model.saveSite(edited(origin), originalOrigin: original, expectedRevision: model.snapshot?.revision, approvedOrigin: approved), message)
        requireModel(model.inputErrorCode == code && model.canEdit, message + ": reported as a correctable input error")
        try requireModel(store.readSnapshot() == loaded && model.snapshot == loaded, message + ": nothing is written")
    }
    try refuses(new, from: old, approved: nil, "The old approval must not follow a rule to another host")
    for origin in ["https://sub.old.example.org", "https://old.example.org:8443", "HTTPS://NEW.example.org/path"] {
        try refuses(origin, from: old, approved: nil, "Every other normalized origin needs its own approval: " + origin)
    }
    try refuses(new, from: old, approved: old, "Approving the previous host does not cover the new one")
    try refuses(new, from: old, approved: "https://other.example.org", "Approving a third host does not cover the new one")
    try refuses(new, from: old, approved: "", "An approval that named no site covers no site")
    try refuses(old, from: old, approved: new, "Returning to the stored host after approving another one asks again")
    try refuses(new, from: nil, approved: old, "Retyping the host of a new rule after approval asks again")
    try refuses("https://taken.example.org", from: old, approved: nil, code: "duplicate-origin", "A duplicate is reported before asking for approval")

    var unchanged = edited("https://OLD.example.org:443/signup")
    unchanged.nameStyle = "female"
    requireModel(model.saveSite(unchanged, originalOrigin: old, expectedRevision: loaded.revision), "Case, default port and path changes keep the approval")
    requireModel(model.inputErrorCode == nil && model.snapshot?.policy.siteOverrides.first?.origin == old && model.snapshot?.policy.siteOverrides.first?.autoApproved == true, "The same normalized origin stays approved")
    requireModel(model.saveSite(edited(new + "/path"), originalOrigin: old, expectedRevision: model.snapshot?.revision, approvedOrigin: new), "Fresh approval of the new host saves")
    var stored = try store.readSnapshot().policy.siteOverrides
    requireModel(stored.map(\.origin) == [new, "https://taken.example.org"] && stored[0].mode == "auto" && stored[0].autoApproved, "The approved host replaces the old rule")
    requireModel(model.saveSite(edited(old, mode: "confirm"), originalOrigin: new, expectedRevision: model.snapshot?.revision), "A confirm-mode rule may move without approval")
    stored = try store.readSnapshot().policy.siteOverrides
    requireModel(stored[0].origin == old && stored[0].mode == "confirm" && !stored[0].autoApproved, "Moving a rule clears its stored approval")
    print("Native settings origin approval passed")
}

@MainActor
func exerciseMarkerFailure() throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let store = NativePolicyStore(directory: directory)
    let saved = try store.prepareForApp()
    let marker = directory.appendingPathComponent("settings.initialized.v1")
    try FileManager.default.removeItem(at: marker)
    try FileManager.default.createDirectory(at: marker, withIntermediateDirectories: true)
    let runtime = try store.readRuntimeSnapshot()
    requireModel(runtime == saved, "Runtime policy stays readable even when the initialization marker is inaccessible")
    let model = NativeSettingsModel(store: store, worker: .immediate())
    model.reload()
    requireModel(model.snapshot == nil && model.errorCode == "native-unavailable", "Marker access failure reports native-unavailable without a loaded snapshot")
    requireModel(model.settingsState == .reloadNeeded, "Ambiguous preparation failure maps to reloadNeeded rather than unavailable")
    print("Native settings marker failure passed")
}

/// Outcomes reach the main actor only when it is free, so everything queued in one turn is concurrent.
@MainActor
func exerciseSaveFailureDuringReload() async throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: directory) }
    let store = NativePolicyStore(directory: directory), worker = NativeStoreWorker(label: "save-failure")
    let model = NativeSettingsModel(store: store, worker: worker)
    func drain() async { await withCheckedContinuation { done in _ = worker.run {} completion: { done.resume(); return true } } }
    model.reload()
    await drain()
    for reloadsAgain in [false, true] {
        let peer = try store.savePolicy(.defaults, expectedRevision: model.snapshot!.revision)
        requireModel(model.addExcluded("https://lost.example.org", expectedRevision: model.snapshot?.revision), "The conflict is not known yet")
        // The second pass reloads once more after the failure arrived but before it could be shown.
        if reloadsAgain { _ = worker.run {} completion: { model.reload(); return true } }
        model.reload()
        await drain()
        await drain()
        requireModel(model.errorCode == "stale-settings" && !model.canEdit && model.settingsState == .reloadNeeded, "A concurrent reload must not hide a failed save")
        requireModel(model.snapshot == peer, "The reloaded settings are shown beside the failure")
        model.reload()
        await drain()
        requireModel(model.errorCode == nil && model.canEdit && model.snapshot == peer, "A reload after the failure clears it")
    }
    print("Native settings save failure during reload passed")
}

try await MainActor.run { try exerciseNativeModel(); try exerciseInputErrors(); try exerciseOriginApproval(); try exerciseMarkerFailure(); try exerciseHostFirstMigration() }
try await exerciseSaveFailureDuringReload()
