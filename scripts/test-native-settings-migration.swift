import Foundation

private final class ReadHookIO: NativePolicyFileIO {
    private let real = NativePolicySystemIO()
    var onRead: ((URL) -> Void)?
    func read(_ url: URL) throws -> Data? { onRead?(url); return try real.read(url) }
    func writeAtomically(_ data: Data, to url: URL) throws { try real.writeAtomically(data, to: url) }
    func remove(_ url: URL) throws { try real.remove(url) }
}

/// Compiled together with `test-native-settings-model.swift`, which runs it.
@MainActor
func exerciseHostFirstMigration() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    var legacy = NativePolicy.defaults
    legacy.excludedOrigins = ["https://legacy.example.org"]
    func fixture(_ name: String) throws -> (directory: URL, store: NativePolicyStore, model: NativeSettingsModel, io: ReadHookIO) {
        let directory = root.appendingPathComponent(name)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let io = ReadHookIO()
        let model = NativeSettingsModel(store: NativePolicyStore(directory: directory, io: io), worker: .immediate())
        model.reload()
        requireModel(model.canEdit, "Migration fixture starts with editable defaults: " + name)
        return (directory, NativePolicyStore(directory: directory), model, io)
    }
    func requireOffer(_ model: NativeSettingsModel, _ candidate: NativeMigrationCandidate, _ revision: String, _ message: String) {
        requireModel(model.snapshot == nil && model.pending == candidate && !model.cleanupNeeded && !model.canEdit && model.errorCode == nil, message)
        requireModel(model.legacyRevision == revision, message + ": adoption is pinned to the untouched defaults")
    }

    let untouched = try fixture("untouched")
    let defaults = untouched.model.snapshot!
    let candidate = try untouched.store.stageImport(legacy, sourceProfile: "default")
    untouched.model.reload()
    requireOffer(untouched.model, candidate, defaults.revision, "Untouched defaults offer the import, never its cleanup")
    requireModel(untouched.model.adopt(candidate, expectedRevision: untouched.model.legacyRevision), "The offer can be adopted")
    requireModel(untouched.model.canEdit && untouched.model.snapshot?.policy.excludedOrigins == legacy.excludedOrigins, "Adoption restores the exclusions")

    // Safari stages its candidate as soon as the store lock is free. A second look at the settings within one load
    // means that the lock was released in between, so the candidate is put there exactly then.
    let raced = try fixture("raced")
    let racedDefaults = raced.model.snapshot!
    let stagedData = try JSONEncoder().encode(candidate)
    var settingsReads = 0
    var stagingDuringLoad: [String] = []
    raced.io.onRead = { url in
        if url.lastPathComponent == "pending-migration.json" {
            do { _ = try raced.store.stageImport(legacy, sourceProfile: "default"); stagingDuringLoad.append("ok") }
            catch { stagingDuringLoad.append((error as? NativePolicyError)?.code ?? "other") }
        }
        guard url.lastPathComponent == "settings.v1.json" else { return }
        settingsReads += 1
        if settingsReads == 2 { try? stagedData.write(to: raced.directory.appendingPathComponent("pending-migration.json")) }
    }
    raced.model.reload()
    raced.io.onRead = nil
    requireModel(!raced.model.cleanupNeeded, "A candidate staged during a load must not be offered for deletion")
    requireModel(settingsReads == 1, "One load classifies settings and candidate from a single read")
    requireModel(!stagingDuringLoad.isEmpty && stagingDuringLoad.allSatisfy { $0 == "native-busy" }, "Nothing can be staged while a load classifies the candidate")
    requireModel(raced.model.snapshot == racedDefaults && raced.model.pending == nil && raced.model.canEdit, "The load shows the settings it read")
    let late = try raced.store.stageImport(legacy, sourceProfile: "default")
    raced.model.reload()
    requireOffer(raced.model, late, racedDefaults.revision, "A candidate staged right after a load is offered by the next one")

    let chosen = try fixture("chosen")
    requireModel(chosen.model.addExcluded("https://mine.example.org", expectedRevision: chosen.model.snapshot?.revision), "Chosen fixture saves an edit")
    let edited = chosen.model.snapshot!
    let leftover = chosen.directory.appendingPathComponent("pending-migration.json")
    try stagedData.write(to: leftover)
    chosen.model.reload()
    requireModel(chosen.model.snapshot == edited && chosen.model.pending == candidate && chosen.model.cleanupNeeded && chosen.model.canEdit, "A leftover beside chosen settings is offered for cleanup")
    try Data("garbage".utf8).write(to: leftover)
    chosen.model.reload()
    requireModel(chosen.model.snapshot == edited && chosen.model.pending == nil && !chosen.model.cleanupNeeded && chosen.model.canEdit && chosen.model.errorCode == nil, "A damaged leftover beside chosen settings is ignored")
    print("Native settings host-first migration passed")
}
