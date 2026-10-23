import Foundation
import CryptoKit

func runPolicyVectors() {
    do {
        var site = NativeSiteOverride(origin: "https://example.org")
        let keys = jsonObject(site)
        check(Set(keys.keys) == ["origin", "trigger", "mode", "autoApproved", "fillPassword", "fillTel", "nameStyle"], "override keys exact: \(keys.keys)")
        check(keys["trigger"] as? String == "load" && keys["mode"] as? String == "confirm" && keys["nameStyle"] as? String == "any", "override string defaults")
        check(keys["autoApproved"] as? Bool == false && keys["fillPassword"] as? Bool == false && keys["fillTel"] as? Bool == false, "override bool defaults")
        site.origin = "https://other.example.org"
        check(site == site && site != NativeSiteOverride(origin: "https://example.org"), "override Equatable and mutable origin")

        let defaults = NativePolicy.defaults
        check(jsonObject(defaults).keys.sorted() == ["excludedOrigins", "scopeConfirmed", "siteOverrides", "version"], "policy keys exact")
        check(jsonObject(defaults)["version"] as? Int == 3 && jsonObject(defaults)["scopeConfirmed"] as? Bool == true, "defaults v3 need no user confirmation")
        check(originsOf(defaults).isEmpty && overridesOf(defaults).isEmpty, "defaults empty")
        check(defaults == pol(), "defaults equal decoded canonical empty policy")
        check(outcome { try defaults.validated() } == "ok" && (try? defaults.validated()) == defaults, "defaults validated is identity")

        let codes = (fixture["errorCodes"] as! [String])
        check(codes.count == 12, "twelve shared error codes")
        check(NativePolicyError.self is Error.Type, "NativePolicyError is Error")
    }

    for vector in fixture["origins"] as! [[String: Any]] {
        let input = vector["input"] as! String
        let expected = vector["expected"] as? String
        let actual = try? NativeOrigin.normalize(input)
        check(actual == expected, "origin vector \(input.debugDescription): expected \(String(describing: expected)) got \(String(describing: actual))")
    }

    for vector in fixture["policies"] as! [[String: Any]] {
        let name = vector["name"] as! String
        let json = Data((vector["json"] as! String).utf8)
        let decodeRejects = vector["decodeRejects"] as? Bool ?? false
        let decoded = try? JSONDecoder().decode(NativePolicy.self, from: json)
        if decodeRejects { check(decoded == nil, "Codable must reject: \(name)") }
        let validated = decoded.flatMap { try? $0.validated() }
        if let expected = vector["expected"] as? [String: Any] {
            check(validated != nil, "must accept: \(name)")
            if let validated = validated {
                check(sortedData(jsonObject(validated)) == sortedData(expected), "canonical parity: \(name)")
                check((try? validated.validated()) == validated, "validated idempotent: \(name)")
            }
        } else {
            check(validated == nil, "must reject: \(name)")
            if let decoded = decoded {
                let dir = makeDirectory()
                let store = NativePolicyStore(directory: dir)
                check(outcome { try store.savePolicy(decoded, expectedRevision: nil) } == "native-invalid-settings", "save rejects invalid: \(name)")
                check(listing(dir).filter { $0 != "settings.lock" }.isEmpty, "invalid save writes nothing: \(name)")
            }
        }
    }
}
