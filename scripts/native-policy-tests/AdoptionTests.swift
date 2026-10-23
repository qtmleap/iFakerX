import Foundation
import CryptoKit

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
