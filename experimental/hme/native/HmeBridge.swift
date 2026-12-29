#if IFAKERX_HME_PUBLIC || (DEBUG && IFAKERX_HME_EXPERIMENT)
import Foundation

struct NativeHmeBridge {
    let store: NativeHmeStore
    func response(to message: [String: Any], sourceProfile: String?) -> [String: Any] {
        let requestId = (message["requestId"] as? String).flatMap { hmeIsUUID($0) ? $0 : nil } ?? ""
        let base: [String: Any] = ["protocol": 1, "requestId": requestId]
        func failure(_ reason: String) -> [String: Any] { base.merging(["ok": false, "reason": reason]) { _, next in next } }
        let common: Set = ["channel", "protocol", "requestId", "operation"]
        let pinned: Set = ["catalogRevision", "preferencesRevision", "siteRulesRevision"]
        let keys = Set(message.keys)
        guard message["channel"] as? String == "ifakerx-hme", hmeIsOne(message["protocol"]), !requestId.isEmpty,
              let operation = message["operation"] as? String, ["get-preferences", "get-selected"].contains(operation),
              keys == common || operation == "get-selected" && keys == common.union(pinned),
              keys == common || pinned.allSatisfy({ (message[$0] as? String).map(hmeIsUUID) == true }),
              let data = try? JSONSerialization.data(withJSONObject: message), data.count <= 4096 else { return failure("invalid-request") }
        guard let sourceProfile, hmeIsProfile(sourceProfile) else { return failure("unsupported-profile") }
        var result = base.merging(["ok": true, "context": ["profileId": sourceProfile.lowercased()]]) { _, next in next }
        do {
            if operation == "get-preferences" {
                let (preferences, siteRules) = try store.readPreferencesWithRules()
                result["preferences"] = preferences.dictionary
                result["siteRules"] = siteRules.dictionary
            } else {
                let (preferences, catalog, siteRules) = try store.readSelectionWithRules(catalogRevision: message["catalogRevision"] as? String,
                                                                                         preferencesRevision: message["preferencesRevision"] as? String, siteRulesRevision: message["siteRulesRevision"] as? String)
                let alias: Any = preferences.enabled ? (catalog.selectedAddress.map { $0 as Any } ?? NSNull()) : NSNull()
                result["selection"] = ["revision": catalog.revision, "preferences": preferences.dictionary,
                                       "siteRules": siteRules.dictionary, "alias": alias]
            }
            return result
        } catch let error as HmeError {
            let known: Set = ["catalog-unavailable", "settings-changed", "settings-unavailable", "site-rules-unavailable", "invalid-request"]
            return failure(known.contains(error.code) ? error.code : "settings-unavailable")
        } catch { return failure("settings-unavailable") }
    }
}
#endif
