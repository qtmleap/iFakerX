import CryptoKit
import Foundation

func runBridge() {
    do {
        let dir = makeDirectory()
        let io = FaultIO()
        let store = NativePolicyStore(directory: dir, io: io)
        let bridge = NativePolicyBridge(store: store)
        let id = UUID().uuidString
        func request(_ op: String, id: String = id, extra: [String: Any] = [:]) -> [String: Any] {
            var req: [String: Any] = ["protocol": 1, "requestId": id, "operation": op]
            for (key, value) in extra { req[key] = value }
            return req
        }
        func policyDictionary(_ policy: NativePolicy) -> [String: Any] { jsonObject(policy) }

        let absent = bridge.response(to: request("get-settings"), sourceProfile: nil)
        check(Set(absent.keys) == ["protocol", "requestId", "error"] && absent["error"] as? String == "native-settings-absent" &&
            absent["requestId"] as? String == id && absent["protocol"] as? Int == 1, "absent response exact: \(absent)")
        check(listing(dir) == ["settings.lock"], "read-only handler may only create the lock file: \(listing(dir))")

        let saved = try! store.savePolicy(pol(scope: true, excluded: ["https://a.example.org"]), expectedRevision: nil)
        let activeBytes = bytes(active(dir)), activeTime = mtime(active(dir))
        io.log = []
        let ok = bridge.response(to: request("get-settings"), sourceProfile: nil)
        check(Set(ok.keys) == ["protocol", "requestId", "snapshot"] && ok["requestId"] as? String == id && ok["protocol"] as? Int == 1, "ok response exact keys: \(ok.keys)")
        let snapshot = ok["snapshot"] as? [String: Any]
        check(snapshot != nil && JSONSerialization.isValidJSONObject(ok) && sortedData(snapshot!) == sortedData(jsonObject(saved)), "snapshot returned verbatim from store")
        check(io.log.allSatisfy { $0.hasPrefix("read:") } && bytes(active(dir)) == activeBytes && mtime(active(dir)) == activeTime, "get-settings performs only reads: \(io.log)")

        // stage-import via bridge: active (confirmed) -> already-active, nothing written
        io.log = []
        let blocked = bridge.response(to: request("stage-import", extra: ["policy": policyDictionary(legacyPolicy)]), sourceProfile: "default")
        check(blocked["error"] as? String == "native-already-active" && bytes(pending(dir)) == nil, "bridge stage blocked by confirmed active: \(blocked)")
        check(!io.log.contains(where: { $0.hasPrefix("write:") || $0.hasPrefix("remove:") }), "no writes when rejected")

        // fresh container for staging
        let sdir = makeDirectory()
        let sio = FaultIO()
        let sstore = NativePolicyStore(directory: sdir, io: sio)
        let sbridge = NativePolicyBridge(store: sstore)
        let reqPolicy = policyDictionary(legacyPolicy)
        let noProfile = sbridge.response(to: request("stage-import", extra: ["policy": reqPolicy]), sourceProfile: nil)
        check(noProfile["error"] as? String == "native-profile-unavailable" && bytes(pending(sdir)) == nil, "missing OS profile rejected, no guessing: \(noProfile)")
        let badProfile = sbridge.response(to: request("stage-import", extra: ["policy": reqPolicy]), sourceProfile: "../x")
        check(badProfile["error"] as? String == "native-invalid-request" && bytes(pending(sdir)) == nil, "invalid profile rejected")
        sio.log = []
        let staged = sbridge.response(to: request("stage-import", extra: ["policy": reqPolicy]), sourceProfile: profileA)
        check(Set(staged.keys) == ["protocol", "requestId", "candidateId", "candidateHash"] && staged["requestId"] as? String == id, "stage response exact: \(staged)")
        let stored = try? sstore.readPending()
        check(stored != nil && staged["candidateId"] as? String == stored?.candidateId && staged["candidateHash"] as? String == stored?.hash, "response matches stored candidate")
        check(bytes(active(sdir)) == nil && listing(sdir) == ["pending-migration.json", "settings.lock"], "stage-import writes only pending: \(listing(sdir))")
        check(!sio.log.contains("write:settings.v1.json") && !sio.log.contains("remove:settings.v1.json"), "never touches active: \(sio.log)")
        let repeatStage = sbridge.response(to: request("stage-import", id: UUID().uuidString, extra: ["policy": reqPolicy]), sourceProfile: profileA)
        check(repeatStage["candidateId"] as? String == staged["candidateId"] as? String, "bridge staging idempotent")
        let conflict = sbridge.response(to: request("stage-import", extra: ["policy": policyDictionary(pol(excluded: ["https://x.example.org"]))]), sourceProfile: profileA)
        check(conflict["error"] as? String == "migration-pending", "bridge conflict code")
        // invalid policy: strict Bool vs number, unknown key, 101 entries, no echo
        var numeric = reqPolicy; numeric["scopeConfirmed"] = 1
        var extraKey = reqPolicy; extraKey["secret"] = "SECRETMARKER"
        let tooMany = policyDictionary(decodePolicy(policyJSON(excluded: (0 ..< 101).map { "https://s\($0).example.org" })))
        for (name, bad) in [("numeric bool", numeric), ("unknown key", extraKey), ("101 entries", tooMany),
                            ("marker origin", policyDictionary(decodePolicy(policyJSON(excluded: ["http://SECRETMARKER.example.org"]))))]
        {
            let fresh = NativePolicyBridge(store: NativePolicyStore(directory: makeDirectory()))
            let response = fresh.response(to: request("stage-import", extra: ["policy": bad]), sourceProfile: "default")
            check(["native-invalid-request", "native-invalid-settings"].contains(response["error"] as? String ?? ""), "bad policy rejected: \(name) \(response)")
            let text = String(decoding: sortedData(response), as: UTF8.self)
            check(!text.contains("SECRETMARKER"), "response never echoes input: \(name)")
        }

        // request strictness
        let strict: [(String, [String: Any])] = [
            ("protocol 2", ["protocol": 2, "requestId": id, "operation": "get-settings"]),
            ("protocol bool", ["protocol": true, "requestId": id, "operation": "get-settings"]),
            ("protocol string", ["protocol": "1", "requestId": id, "operation": "get-settings"]),
            ("protocol missing", ["requestId": id, "operation": "get-settings"]),
            ("requestId missing", ["protocol": 1, "operation": "get-settings"]),
            ("requestId number", ["protocol": 1, "requestId": 7, "operation": "get-settings"]),
            ("requestId not uuid", ["protocol": 1, "requestId": "SECRETMARKER", "operation": "get-settings"]),
            ("operation missing", ["protocol": 1, "requestId": id]),
            ("operation number", ["protocol": 1, "requestId": id, "operation": 3]),
            ("unknown key", ["protocol": 1, "requestId": id, "operation": "get-settings", "extra": 1]),
            ("get-settings with policy", ["protocol": 1, "requestId": id, "operation": "get-settings", "policy": reqPolicy]),
            ("stage-import without policy", ["protocol": 1, "requestId": id, "operation": "stage-import"]),
            ("stage-import extra key", ["protocol": 1, "requestId": id, "operation": "stage-import", "policy": reqPolicy, "candidateId": id]),
        ]
        for (name, req) in strict {
            let response = sbridge.response(to: req, sourceProfile: "default")
            check(response["error"] as? String == "native-invalid-request", "strict request: \(name) -> \(response)")
            check(response["snapshot"] == nil && response["candidateId"] == nil, "no success payload: \(name)")
            let text = String(decoding: sortedData(response), as: UTF8.self)
            check(!text.contains("SECRETMARKER"), "no echo of invalid identifiers: \(name)")
            if name == "requestId not uuid" || name == "requestId missing" || name == "requestId number" {
                check(response["requestId"] == nil, "invalid requestId not echoed: \(name)")
            }
        }
        for op in ["save-policy", "reset-policy", "adopt-pending", "discard-pending", "savePolicy", "read-pending", "GET-SETTINGS", ""] {
            let response = bridge.response(to: request(op), sourceProfile: "default")
            check(["native-unsupported", "native-invalid-request"].contains(response["error"] as? String ?? ""), "unsupported operation \(op.debugDescription): \(response)")
            check(response["requestId"] as? String == id && response["protocol"] as? Int == 1, "valid identifiers echoed on operation errors")
        }
        let afterAll = bytes(active(dir))
        check(afterAll == activeBytes && mtime(active(dir)) == activeTime, "active file never changed by bridge")

        // corrupt active and unavailable through bridge
        try! Data("garbage".utf8).write(to: active(dir))
        let corrupt = bridge.response(to: request("get-settings"), sourceProfile: nil)
        check(corrupt["error"] as? String == "native-invalid-settings" && corrupt["snapshot"] == nil, "corrupt -> fixed code")
        let unavailable = NativePolicyBridge(store: NativePolicyStore(directory: nil)).response(to: request("get-settings"), sourceProfile: nil)
        check(unavailable["error"] as? String == "native-unavailable" && unavailable["requestId"] as? String == id, "unavailable -> fixed code")
        let groupBridge = NativePolicyBridge(store: NativePolicyStore.appGroup()).response(to: request("get-settings"), sourceProfile: nil)
        check(groupBridge["error"] as? String == "native-unavailable", "appGroup bridge without container unavailable")
        let allowed = Set(fixture["errorCodes"] as! [String])
        for response in [absent, blocked, noProfile, badProfile, conflict, corrupt, unavailable, groupBridge] {
            check(allowed.contains(response["error"] as? String ?? ""), "only fixed codes: \(response)")
        }
    }
}
