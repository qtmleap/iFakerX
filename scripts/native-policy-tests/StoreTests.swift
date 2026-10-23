import Foundation
import CryptoKit

func runStore() {
    do {
        let none = NativePolicyStore(directory: nil)
        check(outcome { try none.readSnapshot() } == "native-unavailable", "nil directory read")
        check(outcome { try none.savePolicy(.defaults, expectedRevision: nil) } == "native-unavailable", "nil directory save")
        check(outcome { try none.readPending() } == "native-unavailable", "nil directory pending")
        check(outcome { try none.stageImport(.defaults, sourceProfile: "default") } == "native-unavailable", "nil directory stage")
        check(outcome { try none.adoptPending(candidateId: UUID().uuidString, hash: String(repeating: "a", count: 64), sourceProfile: "default", expectedRevision: nil) } == "native-unavailable", "nil directory adopt")
        check(outcome { try none.discardPending(candidateId: UUID().uuidString) } == "native-unavailable", "nil directory discard")
        check(outcome { try none.resetPolicy() } == "native-unavailable", "nil directory reset")
        let group = NativePolicyStore.appGroup()
        check(outcome { try group.readSnapshot() } == "native-unavailable", "unsubstituted/unentitled app group is unavailable, not private fallback")
        let missing = NativePolicyStore(directory: makeDirectory().appendingPathComponent("does-not-exist", isDirectory: true))
        check(outcome { try missing.readSnapshot() } == "native-unavailable", "missing container directory")
        check(outcome { try missing.savePolicy(.defaults, expectedRevision: nil) } == "native-unavailable", "missing container save creates nothing")
        let fileDir = makeDirectory().appendingPathComponent("file")
        try! Data("x".utf8).write(to: fileDir)
        check(outcome { try NativePolicyStore(directory: fileDir).readSnapshot() } == "native-unavailable", "directory that is a file")
    }

    do {
        let dir = makeDirectory()
        let store = NativePolicyStore(directory: dir)
        check(outcome { try store.readSnapshot() } == "native-settings-absent", "absent active file")
        check(listing(dir).filter { $0 != "settings.lock" }.isEmpty, "read of absent state writes no document")
        check(outcome { try store.savePolicy(.defaults, expectedRevision: UUID().uuidString) } == "stale-settings", "non-nil revision cannot create absent file")
        check(bytes(active(dir)) == nil, "failed CAS creates nothing")

        let first = try! store.savePolicy(pol(excluded: ["https://B.example.org:443/x"]), expectedRevision: nil)
        check(first.schemaVersion == 1 && isUUID(first.revision), "snapshot schema/revision")
        check(first.migrationReceipt == .fresh && (jsonObject(first)["migrationReceipt"] as? [String: Any])?["kind"] as? String == "fresh", "native app save records the fresh receipt")
        check(originsOf(first.policy) == ["https://b.example.org"], "stored origin canonicalized")
        check(Set(jsonObject(first).keys) == ["schemaVersion", "revision", "policy", "migrationReceipt"], "snapshot keys exact")
        check(Set(fileObject(active(dir))!.keys) == ["schemaVersion", "revision", "policy", "migrationReceipt"], "file keys exact")
        check((try? store.readSnapshot())?.revision == first.revision, "readback revision stable")
        check(outcome { try store.savePolicy(.defaults, expectedRevision: nil) } == "stale-settings", "nil revision never overwrites present state")
        check(outcome { try store.savePolicy(.defaults, expectedRevision: UUID().uuidString) } == "stale-settings", "wrong revision")
        check((try? store.readSnapshot())?.revision == first.revision, "stale saves leave state")

        let same = try! store.savePolicy(first.policy, expectedRevision: first.revision)
        check(same.revision != first.revision && isUUID(same.revision), "identical save still gets fresh revision")
        check(outcome { try store.savePolicy(.defaults, expectedRevision: first.revision) } == "stale-settings", "old revision rejected after identical save")

        let confirmed = try! store.savePolicy(pol(scope: true), expectedRevision: same.revision)
        let receipt = jsonObject(confirmed)["migrationReceipt"] as? [String: Any]
        check(receipt?["kind"] as? String == "fresh" && receipt?.keys.count == 1, "fresh activation records fresh receipt only: \(String(describing: receipt))")
        let later = try! store.savePolicy(pol(scope: true, excluded: ["https://later.example.org"]), expectedRevision: confirmed.revision)
        check((jsonObject(later)["migrationReceipt"] as? [String: Any])?["kind"] as? String == "fresh", "ordinary save preserves fresh receipt")
        let reset = try! store.resetPolicy()
        check(reset.policy == .defaults && reset.migrationReceipt == .fresh && reset.policy.scopeConfirmed && reset.revision != later.revision && isUUID(reset.revision), "reset returns confirmed-wire defaults with the fresh receipt")
        check((try? store.readSnapshot())?.revision == reset.revision, "reset persisted")
        check(outcome { try store.savePolicy(pol(scope: true), expectedRevision: later.revision) } == "stale-settings", "pre-reset revision stale")
        check(listing(dir) == ["settings.initialized.v1", "settings.lock", "settings.v1.json"], "no temp files or stray documents: \(listing(dir))")
    }

    do {
        let dir = makeDirectory()
        let store = NativePolicyStore(directory: dir)
        let base = try! store.savePolicy(pol(excluded: ["https://a.example.org"], overrides: [ovJSON("https://shop.example.org")]), expectedRevision: nil)
        let good = fileObject(active(dir))!
        let importedReceipt: [String: Any] = ["kind": "imported", "candidateId": UUID().uuidString, "sourceProfile": "default", "hash": String(repeating: "a", count: 64)]
        let override0: [String: Any] = ["origin": "https://shop.example.org", "trigger": "focus", "mode": "confirm", "autoApproved": false, "fillPassword": false, "fillTel": false, "nameStyle": "any"]
        let corruptions: [(String, [String: Any])] = [
            ("unknown top key", set(good, ["extra"], 1)),
            ("missing schemaVersion", set(good, ["schemaVersion"], nil)),
            ("missing revision", set(good, ["revision"], nil)),
            ("missing policy", set(good, ["policy"], nil)),
            ("schemaVersion 2", set(good, ["schemaVersion"], 2)),
            ("schemaVersion true", set(good, ["schemaVersion"], true)),
            ("schemaVersion string", set(good, ["schemaVersion"], "1")),
            ("revision not uuid", set(good, ["revision"], "not-a-uuid")),
            ("revision number", set(good, ["revision"], 5)),
            ("policy version 4", set(good, ["policy", "version"], 4)),
            ("policy version bool", set(good, ["policy", "version"], true)),
            ("scopeConfirmed number", set(good, ["policy", "scopeConfirmed"], 1)),
            ("policy unknown key", set(good, ["policy", "extra"], true)),
            ("policy missing key", set(good, ["policy", "siteOverrides"], nil)),
            ("non-canonical stored origin", set(good, ["policy", "excludedOrigins"], ["https://A.example.org"])),
            ("duplicate stored origins", set(good, ["policy", "excludedOrigins"], ["https://a.example.org", "https://a.example.org"])),
            ("override flag number", set(good, ["policy", "siteOverrides"], [set(override0, ["fillTel"], 0)])),
            ("override unknown key", set(good, ["policy", "siteOverrides"], [set(override0, ["x"], true)])),
            ("override unapproved auto", set(good, ["policy", "siteOverrides"], [set(set(override0, ["mode"], "auto"), ["autoApproved"], false)])),
            ("override http origin", set(good, ["policy", "siteOverrides"], [set(override0, ["origin"], "http://shop.example.org")])),
            ("receipt kind unknown", set(good, ["migrationReceipt"], ["kind": "other"])),
            ("receipt kind number", set(good, ["migrationReceipt"], ["kind": 1])),
            ("receipt fresh with candidateId", set(good, ["migrationReceipt"], ["kind": "fresh", "candidateId": UUID().uuidString])),
            ("receipt fresh with hash", set(good, ["migrationReceipt"], ["kind": "fresh", "hash": String(repeating: "a", count: 64)])),
            ("receipt fresh with profile", set(good, ["migrationReceipt"], ["kind": "fresh", "sourceProfile": "default"])),
            ("receipt imported missing candidateId", set(good, ["migrationReceipt"], set(importedReceipt, ["candidateId"], nil))),
            ("receipt imported missing profile", set(good, ["migrationReceipt"], set(importedReceipt, ["sourceProfile"], nil))),
            ("receipt imported missing hash", set(good, ["migrationReceipt"], set(importedReceipt, ["hash"], nil))),
            ("receipt imported bad candidateId", set(good, ["migrationReceipt"], set(importedReceipt, ["candidateId"], "x"))),
            ("receipt imported bad hash", set(good, ["migrationReceipt"], set(importedReceipt, ["hash"], "abc"))),
            ("receipt unknown key", set(good, ["migrationReceipt"], set(importedReceipt, ["x"], 1))),
        ]
        for (name, object) in corruptions {
            writeObject(object, to: active(dir))
            let before = bytes(active(dir))
            check(outcome { try store.readSnapshot() } == "native-invalid-settings", "readSnapshot rejects: \(name)")
            check(outcome { try store.savePolicy(.defaults, expectedRevision: nil) } == "stale-settings", "nil CAS cannot overwrite corrupt: \(name)")
            check(outcome { try store.stageImport(legacyPolicy, sourceProfile: "default") } == "native-invalid-settings", "stage blocked by corrupt active: \(name)")
            check(bytes(active(dir)) == before && bytes(pending(dir)) == nil, "corrupt state untouched: \(name)")
        }
        let validImported = set(good, ["migrationReceipt"], importedReceipt)
        writeObject(validImported, to: active(dir))
        check(outcome { try store.readSnapshot() } == "ok", "valid imported receipt accepted")
        writeObject(set(good, ["migrationReceipt"], ["kind": "fresh"]), to: active(dir))
        check(outcome { try store.readSnapshot() } == "ok", "valid fresh receipt accepted")

        for garbage in [Data(), Data("not json".utf8), Data("[]".utf8), Data("null".utf8), Data([0xFF, 0xFE, 0x00])] {
            try! garbage.write(to: active(dir))
            check(outcome { try store.readSnapshot() } == "native-invalid-settings", "garbage \(garbage.count) bytes")
            check(outcome { try store.savePolicy(.defaults, expectedRevision: base.revision) } == "stale-settings", "stale revision cannot repair corrupt")
        }
        // explicit recovery only
        check(outcome { try store.resetPolicy() } == "ok" && outcome { try store.readSnapshot() } == "ok", "reset repairs corrupt")
    }

    do {
        let dir = makeDirectory()
        let store = NativePolicyStore(directory: dir)
        let base = try! store.savePolicy(.defaults, expectedRevision: nil)
        var document = bytes(active(dir))!
        check((fixture["limits"] as! [String: Any])["maxDocumentBytes"] as? Int == 131072, "fixture limit")
        var padded = document
        padded.append(Data(repeating: 0x20, count: 131072 - document.count))
        check(padded.count == 131072, "padding math")
        try! padded.write(to: active(dir))
        check(outcome { try store.readSnapshot() } == "ok", "exactly 131072 bytes accepted")
        padded.append(0x20)
        try! padded.write(to: active(dir))
        check(outcome { try store.readSnapshot() } == "native-invalid-settings", "131073 bytes rejected")
        check(outcome { try store.savePolicy(.defaults, expectedRevision: base.revision) } == "stale-settings", "oversize cannot be overwritten by CAS")
        document = Data()

        let staged = try! NativePolicyStore(directory: makeDirectory()).stageImport(legacyPolicy, sourceProfile: "default")
        let pdir = makeDirectory()
        let pstore = NativePolicyStore(directory: pdir)
        _ = try! pstore.stageImport(legacyPolicy, sourceProfile: "default")
        var pbytes = bytes(pending(pdir))!
        pbytes.append(Data(repeating: 0x20, count: 131072 - pbytes.count))
        try! pbytes.write(to: pending(pdir))
        check(outcome { try pstore.readPending() } == "ok", "pending exactly 131072 bytes")
        pbytes.append(0x20)
        try! pbytes.write(to: pending(pdir))
        check(outcome { try pstore.readPending() } == "native-invalid-settings", "pending 131073 bytes rejected")
        check(outcome { try pstore.stageImport(legacyPolicy, sourceProfile: "default") } == "native-invalid-settings", "oversize pending is not overwritten by staging")
        check(staged.candidateId.count == 36, "candidate id shape")
    }
}
