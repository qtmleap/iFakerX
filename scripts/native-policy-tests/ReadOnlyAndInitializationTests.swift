import CryptoKit
import Foundation

func runReadOnlyAndInitialization() {
    if geteuid() != 0 {
        let dir = makeDirectory()
        let store = NativePolicyStore(directory: dir)
        _ = try! store.savePolicy(.defaults, expectedRevision: nil)
        let before = listing(dir)
        try? FileManager.default.removeItem(at: lockFile(dir))
        chmod(dir.path, 0o555)
        let bridge = NativePolicyBridge(store: store)
        let response = bridge.response(to: ["protocol": 1, "requestId": UUID().uuidString, "operation": "get-settings"], sourceProfile: nil)
        check(response["error"] as? String == "native-unavailable", "unwritable container (no lock creatable) is unavailable: \(response)")
        check(listing(dir) == before.filter { $0 != "settings.lock" }, "nothing created in read-only container")
        chmod(dir.path, 0o755)
    }

    do {
        let dir = makeDirectory()
        let store = NativePolicyStore(directory: dir)
        check(outcome { try store.readSnapshot() } == "native-settings-absent" && bytes(sentinel(dir)) == nil, "extension-side read never initializes")
        let first = try! store.prepareForApp()
        check(first.policy == .defaults && first.policy.scopeConfirmed && first.migrationReceipt == .fresh && isUUID(first.revision), "first launch defaults without consent")
        check(bytes(sentinel(dir)) != nil && (try? store.readSnapshot())?.revision == first.revision, "sentinel written and snapshot readable")
        check((try? store.prepareForApp())?.revision == first.revision, "preparing a ready store is a no-op")
        check(listing(dir) == ["settings.initialized.v1", "settings.lock", "settings.v1.json"], "init writes only sentinel, lock and settings: \(listing(dir))")

        try! FileManager.default.removeItem(at: active(dir))
        check(outcome { try store.prepareForApp() } == "native-settings-absent" && bytes(active(dir)) == nil, "lost settings file is not re-initialized")
        check(outcome { try store.readSnapshot() } == "native-settings-absent", "bridge read stays absent after loss")
        let recovered = try! store.resetPolicy()
        check(recovered.policy == .defaults && (try? store.prepareForApp())?.revision == recovered.revision, "explicit reset recovers a lost file")

        let partial = makeDirectory()
        try! Data("{\"initialized\":1}".utf8).write(to: sentinel(partial))
        let partialStore = NativePolicyStore(directory: partial)
        check(outcome { try partialStore.prepareForApp() } == "native-settings-absent" && bytes(active(partial)) == nil, "sentinel-only directory fails closed")

        let faultDir = makeDirectory()
        let faultIO = FaultIO()
        let faultStore = NativePolicyStore(directory: faultDir, io: faultIO)
        faultIO.failWrite = { $0.lastPathComponent == "settings.v1.json" }
        check(outcome { try faultStore.prepareForApp() } == "native-unavailable" && bytes(sentinel(faultDir)) != nil && bytes(active(faultDir)) == nil, "failed first write leaves sentinel without settings")
        faultIO.failWrite = nil
        check(outcome { try faultStore.prepareForApp() } == "native-settings-absent", "retry after partial init does not invent settings")

        let invalid = makeDirectory()
        try! Data("garbage".utf8).write(to: active(invalid))
        let invalidBytes = bytes(active(invalid))
        check(outcome { try NativePolicyStore(directory: invalid).prepareForApp() } == "native-invalid-settings" && bytes(active(invalid)) == invalidBytes && bytes(sentinel(invalid)) == nil, "invalid active is untouched")
        check(outcome { try NativePolicyStore(directory: nil).prepareForApp() } == "native-unavailable", "unavailable container")
        check(outcome { try NativePolicyStore.appGroup().prepareForApp() } == "native-unavailable", "unentitled app group")
        let unreadable = makeDirectory()
        let unreadableIO = FaultIO()
        unreadableIO.failRead = { $0.lastPathComponent == "settings.v1.json" }
        check(outcome { try NativePolicyStore(directory: unreadable, io: unreadableIO).prepareForApp() } == "native-unavailable" && bytes(active(unreadable)) == nil, "unreadable active is not treated as absent")
    }

    do {
        let dir = makeDirectory()
        writeOldFalse(dir, excluded: ["https://blocked.example.org"], overrides: [
            ovJSON("https://shop.example.org", trigger: "load", mode: "auto", approved: true, pw: true, tel: true, style: "female"),
            ovJSON("https://blocked.example.org", mode: "auto", approved: true),
        ])
        let store = NativePolicyStore(directory: dir)
        let prepared = try! store.prepareForApp()
        check(prepared.policy.scopeConfirmed && originsOf(prepared.policy) == ["https://blocked.example.org"], "old exclusions kept, wire flag true")
        let shop = overridesOf(prepared.policy).first { $0["origin"] as? String == "https://shop.example.org" }
        check(shop?["mode"] as? String == "confirm" && shop?["autoApproved"] as? Bool == false, "old auto becomes confirm")
        check(shop?["fillPassword"] as? Bool == false && shop?["fillTel"] as? Bool == false, "old password/phone clear")
        check(shop?["trigger"] as? String == "load" && shop?["nameStyle"] as? String == "female", "old trigger and name kept")
        check(prepared.migrationReceipt == .fresh && (try? store.readSnapshot())?.revision == prepared.revision, "canonical snapshot persisted")
        check((try? store.prepareForApp())?.revision == prepared.revision, "canonicalization happens once")

        let saveDir = makeDirectory()
        let saveStore = NativePolicyStore(directory: saveDir)
        let falseSaved = try! saveStore.savePolicy(pol(scope: false, excluded: ["https://x.example.org"]), expectedRevision: nil)
        check(falseSaved.policy.scopeConfirmed && (try? saveStore.readSnapshot())?.policy.scopeConfirmed == true, "native saves always write true")
        let oldDir = makeDirectory()
        let old = writeOldFalse(oldDir)
        let oldStore = NativePolicyStore(directory: oldDir)
        let oldBytes = bytes(active(oldDir))
        check(outcome { try oldStore.savePolicy(.defaults, expectedRevision: old.revision) } == "stale-settings" && bytes(active(oldDir)) == oldBytes, "old false snapshot must be prepared before editing")
    }

    do {
        let fresh = makeDirectory()
        let freshStore = NativePolicyStore(directory: fresh)
        let candidate = try! freshStore.stageImport(legacyPolicy, sourceProfile: profileA)
        let pendingBytes = bytes(pending(fresh))
        check(outcome { try freshStore.prepareForApp() } == "migration-pending" && bytes(active(fresh)) == nil && bytes(sentinel(fresh)) == nil, "pending beside absent store is not auto-initialized")
        check(bytes(pending(fresh)) == pendingBytes, "pending kept byte for byte")
        let adopted = try! freshStore.adoptPending(candidateId: candidate.candidateId, hash: candidate.hash, sourceProfile: profileA, expectedRevision: nil)
        check(adopted.policy.scopeConfirmed && adopted.migrationReceipt?.kind == "imported" && (try? freshStore.prepareForApp())?.revision == adopted.revision, "adoption makes the store ready")

        let oldDir = makeDirectory()
        let oldStore = NativePolicyStore(directory: oldDir)
        let old = writeOldFalse(oldDir, excluded: ["https://kept.example.org"])
        _ = try! oldStore.stageImport(legacyPolicy, sourceProfile: profileA)
        let oldBytes = bytes(active(oldDir)), oldPending = bytes(pending(oldDir))
        check(outcome { try oldStore.prepareForApp() } == "migration-pending" && bytes(active(oldDir)) == oldBytes && bytes(pending(oldDir)) == oldPending, "pending beside old false store pauses and changes nothing")
        check((try? oldStore.readSnapshot())?.revision == old.revision, "old snapshot still readable for pinned adoption")
        let pausedReply = NativePolicyBridge(store: oldStore).response(to: ["protocol": 1, "requestId": UUID().uuidString, "operation": "get-settings"], sourceProfile: profileA)
        check(pausedReply["error"] as? String == "migration-pending" && pausedReply["snapshot"] == nil, "pending old settings must not authorize runtime input")

        let readyDir = makeDirectory()
        let readyStore = NativePolicyStore(directory: readyDir)
        let ready = try! readyStore.savePolicy(.defaults, expectedRevision: nil)
        try! JSONEncoder().encode(candidate).write(to: pending(readyDir))
        check((try? readyStore.prepareForApp())?.revision == ready.revision && bytes(pending(readyDir)) != nil, "ready store ignores and keeps leftover pending")

        let resetDir = makeDirectory()
        let resetStore = NativePolicyStore(directory: resetDir)
        _ = try! resetStore.stageImport(legacyPolicy, sourceProfile: profileA)
        let reset = try! resetStore.resetPolicy()
        check(bytes(pending(resetDir)) == nil && reset.policy.scopeConfirmed && (try? resetStore.prepareForApp())?.revision == reset.revision, "reset discards pending explicitly")
    }
}
