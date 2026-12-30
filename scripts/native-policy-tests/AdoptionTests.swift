import CryptoKit
import Foundation

func runAdoption() {
    do {
        let dir = makeDirectory()
        let store = NativePolicyStore(directory: dir)
        check(outcome { try store.adoptPending(candidateId: UUID().uuidString, hash: String(repeating: "a", count: 64), sourceProfile: "default", expectedRevision: nil) } == "migration-missing", "adopt without pending")
        let candidate = try! store.stageImport(legacyPolicy, sourceProfile: profileA)
        let pendingBytes = bytes(pending(dir))
        func adopt(_ id: String? = nil, _ hash: String? = nil, _ profile: String? = nil, _ revision: String?) -> String {
            outcome { try store.adoptPending(candidateId: id ?? candidate.candidateId, hash: hash ?? candidate.hash, sourceProfile: profile ?? profileA, expectedRevision: revision) }
        }
        check(adopt(UUID().uuidString, nil, nil, nil) == "migration-stale", "wrong candidate")
        check(adopt(nil, String(repeating: "0", count: 64), nil, nil) == "migration-stale", "wrong hash")
        check(adopt(nil, nil, profileB, nil) == "migration-stale", "wrong profile")
        check(adopt(nil, nil, nil, UUID().uuidString) == "stale-settings", "non-nil revision with absent active")
        check(bytes(pending(dir)) == pendingBytes && bytes(active(dir)) == nil, "failed adoptions change nothing")

        let adopted = try! store.adoptPending(candidateId: candidate.candidateId, hash: candidate.hash, sourceProfile: profileA, expectedRevision: nil)
        check(bytes(pending(dir)) == nil && (try? store.readPending()) == nil, "pending removed after adoption")
        let policyObject = jsonObject(adopted.policy)
        check(policyObject["scopeConfirmed"] as? Bool == true, "native adoption confirms scope, independently of imported approval")
        check(originsOf(adopted.policy) == ["https://legacy.example.org"], "excluded origins preserved")
        let override = overridesOf(adopted.policy).first
        check(override?["mode"] as? String == "confirm" && override?["autoApproved"] as? Bool == false, "auto reset to confirm/unapproved")
        check(override?["fillPassword"] as? Bool == false && override?["fillTel"] as? Bool == false, "password/tel reset")
        check(override?["trigger"] as? String == "load" && override?["nameStyle"] as? String == "female" && override?["origin"] as? String == "https://shop.example.org", "other fields preserved")
        let receipt = jsonObject(adopted)["migrationReceipt"] as? [String: Any]
        check(receipt?["kind"] as? String == "imported" && receipt?["candidateId"] as? String == candidate.candidateId &&
            receipt?["sourceProfile"] as? String == profileA && receipt?["hash"] as? String == candidate.hash && receipt?.count == 4, "imported receipt exact: \(String(describing: receipt))")
        check(sortedData(jsonObject(try! store.readSnapshot())) == sortedData(jsonObject(adopted)), "adopted state persisted exactly")
        check(adopted.revision != "" && isUUID(adopted.revision), "adoption revision")

        // later saves keep imported receipt; scope only via explicit app save
        let saved = try! store.savePolicy(pol(scope: true, excluded: ["https://legacy.example.org"]), expectedRevision: adopted.revision)
        check((jsonObject(saved)["migrationReceipt"] as? [String: Any])?["kind"] as? String == "imported" &&
            (jsonObject(saved)["migrationReceipt"] as? [String: Any])?["hash"] as? String == candidate.hash, "ordinary save preserves imported receipt")
        check(outcome { try store.stageImport(legacyPolicy, sourceProfile: profileA) } == "native-already-active", "activated store rejects import")
        check(["migration-missing", "native-already-active"].contains(adopt(nil, nil, nil, saved.revision)), "no re-adoption after delete")

        // adoption races/states
        let d2 = makeDirectory()
        let s2 = NativePolicyStore(directory: d2)
        let c2 = try! s2.stageImport(legacyPolicy, sourceProfile: profileA)
        let present = writeOldFalse(d2)
        let o2 = { (rev: String?) in outcome { try s2.adoptPending(candidateId: c2.candidateId, hash: c2.hash, sourceProfile: profileA, expectedRevision: rev) } }
        check(o2(nil) == "stale-settings", "nil revision cannot adopt over present active")
        check(o2(UUID().uuidString) == "stale-settings", "wrong revision")
        check(bytes(pending(d2)) != nil, "stale adopt keeps pending")
        check(o2(present.revision) == "ok", "adopt over unconfirmed active with exact revision")
        let d3 = makeDirectory()
        let s3 = NativePolicyStore(directory: d3)
        let c3 = try! s3.stageImport(legacyPolicy, sourceProfile: profileA)
        let confirmedActive = try! s3.savePolicy(pol(scope: true), expectedRevision: nil)
        let before3 = bytes(active(d3))
        check(outcome { try s3.adoptPending(candidateId: c3.candidateId, hash: c3.hash, sourceProfile: profileA, expectedRevision: confirmedActive.revision) } == "native-already-active", "confirmed active rejects adoption")
        check(bytes(active(d3)) == before3 && bytes(pending(d3)) != nil, "rejected adoption changes nothing")
        // replaced pending between review and adoption
        let d4 = makeDirectory()
        let s4 = NativePolicyStore(directory: d4)
        let c4 = try! s4.stageImport(legacyPolicy, sourceProfile: profileA)
        _ = try! s4.discardPending(candidateId: c4.candidateId)
        let replacement = try! s4.stageImport(pol(excluded: ["https://swapped.example.org"]), sourceProfile: profileA)
        check(outcome { try s4.adoptPending(candidateId: c4.candidateId, hash: c4.hash, sourceProfile: profileA, expectedRevision: nil) } == "migration-stale", "replaced candidate rejected")
        check(outcome { try s4.adoptPending(candidateId: replacement.candidateId, hash: c4.hash, sourceProfile: profileA, expectedRevision: nil) } == "migration-stale", "mixed id/hash rejected")
        // tampered pending contents with matching id/hash fields
        var tampered = fileObject(pending(d4))!
        tampered = set(tampered, ["policy", "excludedOrigins"], ["https://evil.example.org"])
        writeObject(tampered, to: pending(d4))
        check(["native-invalid-settings", "migration-stale"].contains(outcome { try s4.adoptPending(candidateId: replacement.candidateId, hash: replacement.hash, sourceProfile: profileA, expectedRevision: nil) }), "tampered pending recomputed hash rejects")
        check(bytes(active(d4)) == nil, "tampered adoption writes nothing")
    }
}

/// The app may be opened before Safari after an upgrade, so it creates defaults before the extension can hand over the old policy.
func runHostFirstUpgrade() {
    func prepared(_ io: NativePolicyFileIO = NativePolicySystemIO()) -> (URL, NativePolicyStore, NativePolicySnapshot) {
        let dir = makeDirectory()
        let store = NativePolicyStore(directory: dir, io: io)
        return try! (dir, store, store.prepareForApp())
    }
    func send(_ store: NativePolicyStore, _ operation: String, _ policy: NativePolicy? = nil) -> [String: Any] {
        var request: [String: Any] = ["protocol": 1, "requestId": UUID().uuidString, "operation": operation]
        if let policy { request["policy"] = jsonObject(policy) }
        return NativePolicyBridge(store: store).response(to: request, sourceProfile: profileA)
    }
    func refusesLegacy(_ dir: URL, _ store: NativePolicyStore, _ name: String) {
        let before = bytes(active(dir))
        check(send(store, "stage-import", legacyPolicy)["error"] as? String == "native-already-active", "late legacy candidate refused: \(name)")
        check(bytes(active(dir)) == before && bytes(pending(dir)) == nil, "refused candidate changes nothing: \(name)")
        check(outcome { try store.prepareForApp() } == "ok" && send(store, "get-settings")["snapshot"] != nil, "settings stay in use: \(name)")
    }

    do {
        let (dir, store, untouched) = prepared()
        let activeBytes = bytes(active(dir))
        let wire = send(store, "get-settings")["snapshot"] as? [String: Any]
        check(wire?["migrationReceipt"] as? [String: String] == ["kind": "fresh"], "untouched defaults look like any fresh settings to the extension")
        check(send(store, "get-settings")["canStageLegacy"] as? Bool == true, "untouched defaults invite the legacy policy")
        check(send(store, "stage-import", .defaults)["error"] as? String == "native-already-active", "an empty legacy policy does not pause the app")
        let staged = send(store, "stage-import", legacyPolicy)
        let candidate = try? store.readPending()
        check(candidate != nil && staged["candidateId"] as? String == candidate?.candidateId, "legacy settings are staged over untouched defaults: \(staged)")
        check(send(store, "stage-import", legacyPolicy)["candidateId"] as? String == candidate?.candidateId, "staging again is idempotent")
        check(bytes(active(dir)) == activeBytes, "staging leaves the active settings alone")
        check(outcome { try store.prepareForApp() } == "migration-pending", "the app offers the migration")
        let offered = try? store.prepareAppState()
        check(offered == NativeAppState(pending: candidate, legacyRevision: untouched.revision) && offered?.cleanupNeeded == false,
              "a candidate beside untouched defaults is importable, never a leftover: \(String(describing: offered))")
        check(bytes(active(dir)) == activeBytes && bytes(pending(dir)) != nil, "offering the migration changes nothing")
        check(send(store, "get-settings")["error"] as? String == "migration-pending", "sites excluded before the upgrade are not filled while the offer is open")
        check((try? store.readSnapshot())?.revision == untouched.revision, "adoption can be pinned to the untouched revision")
        check(outcome { try store.savePolicy(pol(excluded: ["https://new.example.org"]), expectedRevision: untouched.revision) } == "stale-settings", "an edit cannot drop an offer that was never shown")
        guard let candidate else { return }
        func adopt(_ revision: String?) -> NativePolicySnapshot? {
            try? store.adoptPending(candidateId: candidate.candidateId, hash: candidate.hash, sourceProfile: profileA, expectedRevision: revision)
        }
        check(adopt(nil) == nil && adopt(UUID().uuidString) == nil, "adoption stays pinned to the observed revision")
        let adopted = adopt(untouched.revision)
        check(adopted.map { originsOf($0.policy) } == ["https://legacy.example.org"], "adoption restores the excluded sites")
        check((try? store.prepareForApp()) == adopted && (try? store.readRuntimeSnapshot()) == adopted, "restored settings are in use")
        refusesLegacy(dir, store, "after adoption")
    }

    do {
        let (dir, store, untouched) = prepared()
        let edited = try! store.savePolicy(pol(excluded: ["https://mine.example.org"]), expectedRevision: untouched.revision)
        refusesLegacy(dir, store, "after an edit")
        check(send(store, "get-settings")["canStageLegacy"] == nil, "edited settings do not ask for the legacy policy")
        check((try? store.readSnapshot()) == edited, "user edits stay intact")
        _ = try! store.savePolicy(.defaults, expectedRevision: edited.revision)
        refusesLegacy(dir, store, "after editing back to the defaults")

        let candidate = try! NativePolicyStore(directory: makeDirectory()).stageImport(legacyPolicy, sourceProfile: profileA)
        try! JSONEncoder().encode(candidate).write(to: pending(dir))
        let current = try! store.prepareForApp()
        let leftover = try? store.prepareAppState()
        check(leftover == NativeAppState(snapshot: current, pending: candidate) && leftover?.cleanupNeeded == true, "a candidate beside chosen settings is a leftover")
        check(outcome { try store.adoptPending(candidateId: candidate.candidateId, hash: candidate.hash, sourceProfile: profileA, expectedRevision: current.revision) } == "native-already-active", "a leftover candidate never replaces chosen settings")
    }

    do {
        let (resetDir, resetStore, _) = prepared()
        _ = try! resetStore.resetPolicy()
        refusesLegacy(resetDir, resetStore, "after a reset")

        let io = FaultIO()
        let (dir, store, _) = prepared(io)
        let candidate = try! store.stageImport(legacyPolicy, sourceProfile: profileA)
        io.failWrite = { $0 == sentinel(dir) }
        check(outcome { try store.discardPending(candidateId: candidate.candidateId) } == "native-unavailable" && bytes(pending(dir)) != nil, "a refusal that cannot be recorded keeps the offer")
        io.failWrite = nil
        check(outcome { try store.discardPending(candidateId: candidate.candidateId) } == "ok", "the offer can be declined")
        refusesLegacy(dir, store, "after declining")

        for marker in ["{\"initialized\":1}", "garbage", "{\"initialized\":1,\"automaticRevision\":\"\(UUID().uuidString)\"}"] {
            let (oldDir, oldStore, _) = prepared()
            try! Data(marker.utf8).write(to: sentinel(oldDir))
            refusesLegacy(oldDir, oldStore, "marker does not prove untouched defaults: \(marker)")
        }
    }
    runAppStateClassification()
    runCorruptPending()
    print("Host-first upgrade checks done")
}

func runAppStateClassification() {
    let io = FaultIO()
    let dir = makeDirectory()
    let store = NativePolicyStore(directory: dir, io: io)
    let created = try? store.prepareAppState()
    check(created?.snapshot?.policy == .defaults && created == NativeAppState(snapshot: try? store.readSnapshot()), "an empty store is initialized with defaults")

    io.log = []
    io.lockProbe = lockFile(dir)
    check((try? store.prepareAppState()) == created, "classifying a ready store is a no-op")
    check(io.lockViolations == 0 && io.log.filter { $0 == "read:settings.v1.json" }.count == 1, "settings and candidate are read once under one lock: \(io.log)")
    io.lockProbe = nil

    let edited = try! store.savePolicy(pol(excluded: ["https://mine.example.org"]), expectedRevision: created?.snapshot?.revision)
    io.failRead = { $0 == pending(dir) }
    check((try? store.prepareAppState()) == NativeAppState(snapshot: edited, pendingErrorCode: "native-unavailable"), "an unreadable leftover is reported beside the settings")
    io.failRead = nil

    let absent = makeDirectory()
    let absentStore = NativePolicyStore(directory: absent)
    let candidate = try! absentStore.stageImport(legacyPolicy, sourceProfile: profileA)
    check((try? absentStore.prepareAppState()) == NativeAppState(pending: candidate) && bytes(active(absent)) == nil, "a candidate without settings is importable")
    let old = writeOldFalse(absent)
    check((try? absentStore.prepareAppState()) == NativeAppState(pending: candidate, legacyRevision: old.revision), "a candidate beside old unconfirmed settings is importable")
}

/// A damaged candidate only matters to settings that it could still have replaced.
func runCorruptPending() {
    let damaged = Data("garbage".utf8)
    func keepsWorking(_ name: String, _ dir: URL, _ store: NativePolicyStore) {
        try! damaged.write(to: pending(dir))
        check(outcome { try store.prepareForApp() } == "ok", "the app opens beside a damaged candidate: \(name)")
        let state = try? store.prepareAppState()
        check(state != nil && state == NativeAppState(snapshot: try? store.readSnapshot()) && state?.cleanupNeeded == false, "a damaged leftover is not shown: \(name)")
        check((try? store.readRuntimeSettings())?.canStageLegacy == false, "the runtime reads beside a damaged candidate: \(name)")
        let saved = outcome { try store.savePolicy(pol(excluded: ["https://next.example.org"]), expectedRevision: store.readSnapshot().revision) }
        check(saved == "ok" && (try? store.readRuntimeSnapshot()).map { originsOf($0.policy) } == ["https://next.example.org"], "edits are stored beside a damaged candidate: \(name) \(saved)")
        check(outcome { try store.readPending() } == "native-invalid-settings" && bytes(pending(dir)) == damaged, "the damaged candidate is still reported and kept: \(name)")
    }
    func failsClosed(_ name: String, _ dir: URL, _ store: NativePolicyStore) {
        try! damaged.write(to: pending(dir))
        let before = bytes(active(dir)), revision = try? store.readSnapshot().revision
        check(outcome { try store.prepareForApp() } == "native-invalid-settings", "the app does not open over a damaged offer: \(name)")
        check(outcome { try store.prepareAppState() } == "native-invalid-settings", "a damaged offer is not classified: \(name)")
        check(outcome { try store.readRuntimeSettings() } != "ok", "the runtime stays paused by a damaged offer: \(name)")
        if revision != nil { check(outcome { try store.savePolicy(pol(), expectedRevision: revision) } != "ok", "an edit cannot close a damaged offer: \(name)") }
        check(bytes(active(dir)) == before && bytes(pending(dir)) == damaged, "a damaged offer changes nothing: \(name)")
    }
    func scenario(_ run: (String, URL, NativePolicyStore) -> Void, _ name: String, io: NativePolicyFileIO = NativePolicySystemIO(),
                  _ arrange: (URL, NativePolicyStore) throws -> Void)
    {
        let dir = makeDirectory()
        let store = NativePolicyStore(directory: dir, io: io)
        try! arrange(dir, store)
        run(name, dir, store)
    }

    scenario(keepsWorking, "edited") { _, store in
        _ = try store.savePolicy(pol(excluded: ["https://mine.example.org"]), expectedRevision: store.prepareForApp().revision)
    }
    scenario(keepsWorking, "edited back to the defaults") { _, store in
        _ = try store.savePolicy(.defaults, expectedRevision: store.prepareForApp().revision)
    }
    scenario(keepsWorking, "reset") { _, store in _ = try store.prepareForApp(); _ = try store.resetPolicy() }
    scenario(keepsWorking, "adopted") { _, store in
        let revision = try store.prepareForApp().revision
        let candidate = try store.stageImport(legacyPolicy, sourceProfile: profileA)
        _ = try store.adoptPending(candidateId: candidate.candidateId, hash: candidate.hash, sourceProfile: profileA, expectedRevision: revision)
    }
    scenario(keepsWorking, "declined") { _, store in
        _ = try store.prepareForApp()
        try store.discardPending(candidateId: store.stageImport(legacyPolicy, sourceProfile: profileA).candidateId)
    }
    scenario(keepsWorking, "defaults from an older version") { dir, store in
        _ = try store.prepareForApp()
        try Data("{\"initialized\":1}".utf8).write(to: sentinel(dir))
    }
    scenario(keepsWorking, "unconfirmed settings with a receipt") { dir, _ in
        let old = NativePolicySnapshot(revision: UUID().uuidString, policy: pol(scope: false), migrationReceipt: .fresh)
        try JSONEncoder().encode(old).write(to: active(dir))
    }

    scenario(failsClosed, "untouched defaults") { _, store in _ = try store.prepareForApp() }
    scenario(failsClosed, "old unconfirmed settings") { dir, _ in writeOldFalse(dir) }
    scenario(failsClosed, "no settings yet") { _, _ in }

    let io = FaultIO()
    scenario({ _, dir, store in
        io.failRead = { $0 == sentinel(dir) }
        check((try? store.readRuntimeSettings())?.canStageLegacy == false, "an unreadable marker alone does not stop the runtime")
        try! damaged.write(to: pending(dir))
        check(outcome { try store.readRuntimeSettings() } != "ok", "an unreadable marker beside a damaged candidate fails closed")
    }, "unreadable marker", io: io) { _, store in _ = try store.prepareForApp() }

    func marker(_ json: String) -> NativeInitialization? { try? JSONDecoder().decode(NativeInitialization.self, from: Data(json.utf8)) }
    let id = UUID().uuidString
    let old = marker("{\"initialized\":1}")
    check(old != nil && old?.automaticRevision == nil, "markers from older versions still decode")
    check(marker("{\"initialized\":1,\"automaticRevision\":\"\(id)\"}")?.automaticRevision == id, "a current marker decodes")
    for json in ["{}", "{\"initialized\":2}", "{\"initialized\":true}", "{\"automaticRevision\":\"\(id)\"}", "{\"initialized\":1,\"automaticRevision\":\"x\"}",
                 "{\"initialized\":1,\"automaticRevision\":null}", "{\"initialized\":1,\"extra\":1}"]
    {
        check(marker(json) == nil, "malformed marker rejected: \(json)")
    }
    print("Corrupt pending checks done")
}
