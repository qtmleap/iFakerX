import Foundation
import CryptoKit

func runStaging() {
    do {
        for vector in fixture["hashes"] as! [[String: Any]] {
            let dir = makeDirectory()
            let store = NativePolicyStore(directory: dir)
            let profile = vector["sourceProfile"] as! String
            let policy = decodePolicy(vector["policy"] as! String)
            let candidate = try! store.stageImport(policy, sourceProfile: profile)
            let canonical = vector["canonical"] as! String
            let independent = SHA256.hash(data: Data(canonical.utf8)).map { String(format: "%02x", $0) }.joined()
            check(independent == vector["sha256"] as? String, "fixture self-check")
            check(candidate.hash == vector["sha256"] as? String, "hash must hash sorted-key JSON {policy,schemaVersion,sourceProfile} without escaped slashes: \(candidate.hash)")
            check(candidate.schemaVersion == 1 && isUUID(candidate.candidateId) && candidate.sourceProfile == profile, "candidate fields")
            check(Set(fileObject(pending(dir))!.keys) == ["schemaVersion", "candidateId", "sourceProfile", "hash", "policy"], "pending keys exact")
            check(sortedData(jsonObject(candidate.policy)) == sortedData(jsonObject(try! policy.validated())), "candidate stores validated policy")
        }

        let dir = makeDirectory()
        let store = NativePolicyStore(directory: dir)
        check((try? store.readPending()) == nil && outcome { try store.readPending() } == "ok", "no pending is nil, not error")
        check(outcome { try store.discardPending(candidateId: UUID().uuidString) } == "migration-missing", "discard none")
        let first = try! store.stageImport(legacyPolicy, sourceProfile: profileA)
        let firstBytes = bytes(pending(dir))
        check(bytes(active(dir)) == nil, "staging never creates active settings")
        check(listing(dir) == ["pending-migration.json", "settings.lock"], "only pending and lock exist: \(listing(dir))")
        let again = try! store.stageImport(legacyPolicy, sourceProfile: profileA)
        check(again.candidateId == first.candidateId && again.hash == first.hash && bytes(pending(dir)) == firstBytes, "idempotent same profile/content")
        let reformatted = pol(scope: true, excluded: ["HTTPS://Legacy.Example.org:443/path"],
                              overrides: [ovJSON("https://shop.example.org", trigger: "load", mode: "auto", approved: true, pw: true, tel: true, style: "female")])
        check((try? store.stageImport(reformatted, sourceProfile: profileA))?.candidateId == first.candidateId, "idempotent after normalization")
        check(outcome { try store.stageImport(pol(excluded: ["https://other.example.org"]), sourceProfile: profileA) } == "migration-pending", "different content conflicts")
        check(outcome { try store.stageImport(legacyPolicy, sourceProfile: profileB) } == "migration-pending", "different profile conflicts")
        check(bytes(pending(dir)) == firstBytes, "conflicts never overwrite pending")
        check((try? store.readPending())?.candidateId == first.candidateId, "readPending returns candidate")
        check(outcome { try store.discardPending(candidateId: UUID().uuidString) } == "migration-stale", "discard wrong id")
        check(bytes(pending(dir)) == firstBytes, "wrong discard keeps pending")
        check(outcome { try store.discardPending(candidateId: first.candidateId) } == "ok" && bytes(pending(dir)) == nil, "discard removes")
        check(outcome { try store.discardPending(candidateId: first.candidateId) } == "migration-missing", "discard twice")
        check(outcome { try store.stageImport(pol(excluded: ["https://other.example.org"]), sourceProfile: profileB) } == "ok", "stage after discard")

        for profile in ["default", profileA, profileA.lowercased()] {
            check(outcome { try NativePolicyStore(directory: makeDirectory()).stageImport(.defaults, sourceProfile: profile) } == "ok", "profile accepted: \(profile)")
        }
        for profile in ["", " ", "../x", "a b", "default\n", String(repeating: "a", count: 200), "not-a-uuid", "Default"] {
            let d = makeDirectory()
            check(outcome { try NativePolicyStore(directory: d).stageImport(.defaults, sourceProfile: profile) } == "native-invalid-request", "profile rejected: \(profile.debugDescription)")
            check(bytes(pending(d)) == nil, "invalid profile stages nothing")
        }
        let invalid = decodePolicy(policyJSON(excluded: ["http://example.org"]))
        check(outcome { try NativePolicyStore(directory: makeDirectory()).stageImport(invalid, sourceProfile: "default") } == "native-invalid-settings", "invalid policy not staged")

        // active activation blocks staging
        let activeDir = makeDirectory()
        let activeStore = NativePolicyStore(directory: activeDir)
        _ = try! activeStore.savePolicy(pol(scope: true), expectedRevision: nil)
        let activeBefore = bytes(active(activeDir))
        check(outcome { try activeStore.stageImport(legacyPolicy, sourceProfile: "default") } == "native-already-active", "confirmed active rejects staging")
        check(bytes(pending(activeDir)) == nil && bytes(active(activeDir)) == activeBefore, "rejected staging changes nothing")
        let readyDir = makeDirectory()
        let ready = NativePolicyStore(directory: readyDir)
        _ = try! ready.savePolicy(.defaults, expectedRevision: nil)
        check(outcome { try ready.stageImport(legacyPolicy, sourceProfile: "default") } == "native-already-active", "a ready default store is never staged over")
        let unconfirmedDir = makeDirectory()
        let unconfirmed = NativePolicyStore(directory: unconfirmedDir)
        writeOldFalse(unconfirmedDir)
        check(outcome { try unconfirmed.stageImport(legacyPolicy, sourceProfile: "default") } == "ok", "old unconfirmed active allows staging")
    }

    do {
        let dir = makeDirectory()
        let store = NativePolicyStore(directory: dir)
        let candidate = try! store.stageImport(legacyPolicy, sourceProfile: profileA)
        let good = fileObject(pending(dir))!
        let corruptions: [(String, [String: Any])] = [
            ("unknown key", set(good, ["x"], 1)),
            ("missing hash", set(good, ["hash"], nil)),
            ("missing policy", set(good, ["policy"], nil)),
            ("schema 2", set(good, ["schemaVersion"], 2)),
            ("schema bool", set(good, ["schemaVersion"], true)),
            ("bad candidate id", set(good, ["candidateId"], "x")),
            ("short hash", set(good, ["hash"], "abc")),
            ("uppercase hash", set(good, ["hash"], candidate.hash.uppercased())),
            ("hash number", set(good, ["hash"], 5)),
            ("hash mismatch", set(good, ["hash"], String(repeating: "0", count: 64))),
            ("policy tampered", set(good, ["policy", "excludedOrigins"], ["https://evil.example.org"])),
            ("bad profile", set(good, ["sourceProfile"], "../x")),
            ("policy flag number", set(good, ["policy", "scopeConfirmed"], 1)),
        ]
        for (name, object) in corruptions {
            writeObject(object, to: pending(dir))
            let before = bytes(pending(dir))
            check(outcome { try store.readPending() } == "native-invalid-settings", "readPending rejects: \(name)")
            check(outcome { try store.stageImport(legacyPolicy, sourceProfile: profileA) } == "native-invalid-settings", "corrupt pending not overwritten: \(name)")
            check(bytes(pending(dir)) == before, "corrupt pending untouched: \(name)")
        }
    }
}
