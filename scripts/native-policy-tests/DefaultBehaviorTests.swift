import CryptoKit
import Foundation

func runDefaultBehavior() {
    do {
        check(NativeBehavior.builtIn == NativeBehavior(trigger: "load", mode: "confirm", autoApproved: false, fillPassword: false, fillTel: false, nameStyle: "any"), "built-in behavior")
        check(NativePolicy.defaults.defaultBehavior == nil && NativePolicy.defaults.effectiveDefaultBehavior == NativeBehavior.builtIn, "defaults carry no saved behavior and resolve to built-in")
        check(jsonObject(NativePolicy.defaults).keys.sorted() == ["excludedOrigins", "scopeConfirmed", "siteOverrides", "version"], "absent defaultBehavior stays absent on encode")
        let explicit = decodePolicy(polWithDefaults(behaviorJSON()))
        check(explicit.defaultBehavior == NativeBehavior.builtIn && jsonObject(explicit).keys.contains("defaultBehavior"), "explicit built-in stays present")
        check((try? explicit.validated()) == explicit && explicit != NativePolicy.defaults, "explicit built-in is canonical and distinct from absent")
        let full = decodePolicy(polWithDefaults(behaviorJSON(trigger: "focus", mode: "auto", approved: true, pw: true, tel: true, style: "female")))
        check(try! full.validated() == full && full.effectiveDefaultBehavior.fillTel && full.effectiveDefaultBehavior.mode == "auto", "confirmed auto defaults validate and resolve")
        for (name, json) in [("null", "null"), ("array", "[]"), ("empty", "{}"), ("extra key", "{\"trigger\":\"load\",\"mode\":\"confirm\",\"autoApproved\":false,\"fillPassword\":false,\"fillTel\":false,\"nameStyle\":\"any\",\"x\":1}"),
                             ("missing key", "{\"trigger\":\"load\",\"mode\":\"confirm\",\"autoApproved\":false,\"fillPassword\":false,\"fillTel\":false}"),
                             ("flag number", behaviorJSON().replacingOccurrences(of: "\"fillTel\":false", with: "\"fillTel\":1")),
                             ("trigger number", behaviorJSON().replacingOccurrences(of: "\"load\"", with: "1"))]
        {
            check((try? JSONDecoder().decode(NativePolicy.self, from: Data(polWithDefaults(json).utf8))) == nil, "decode rejects defaultBehavior \(name)")
        }
        for (name, json) in [("manual", behaviorJSON(trigger: "manual")), ("unknown trigger", behaviorJSON(trigger: "click")), ("unknown mode", behaviorJSON(mode: "ask")),
                             ("unapproved auto", behaviorJSON(mode: "auto")), ("unknown style", behaviorJSON(style: "robot"))]
        {
            let decoded = decodePolicy(polWithDefaults(json))
            check(outcome { try decoded.validated() } == "native-invalid-settings", "validate rejects defaultBehavior \(name)")
            let dir = makeDirectory()
            check(outcome { try NativePolicyStore(directory: dir).savePolicy(decoded, expectedRevision: nil) } == "native-invalid-settings" && bytes(active(dir)) == nil, "save rejects and writes nothing: \(name)")
        }
        check(try! decodePolicy(polWithDefaults(behaviorJSON(approved: true))).validated().defaultBehavior == NativeBehavior.builtIn, "approval flag on confirm normalizes like overrides")
        let legacyManual = decodePolicy(policyJSON(overrides: [ovJSON("https://legacy.example.org", trigger: "manual", mode: "auto", approved: true)]))
        check(try! legacyManual.validated().siteOverrides.first?.trigger == "manual", "legacy manual site overrides stay readable")

        let unconfirmed = decodePolicy(polWithDefaults(behaviorJSON(trigger: "focus", mode: "auto", approved: true, pw: true, tel: true, style: "female"), scope: false))
        let safe = unconfirmed.effectiveDefaultBehavior
        check(safe == NativeBehavior(trigger: "focus", mode: "confirm", autoApproved: false, fillPassword: false, fillTel: false, nameStyle: "female"), "unconfirmed effective defaults are unarmed")
        check(unconfirmed.defaultBehavior?.mode == "auto", "decoding alone never rewrites stored defaults")

        let dir = makeDirectory()
        let store = NativePolicyStore(directory: dir)
        let saved = try! store.savePolicy(unconfirmed, expectedRevision: nil)
        check(saved.policy.scopeConfirmed && saved.policy.defaultBehavior == safe, "savePolicy sanitizes defaults before confirming scope")
        let keepAuto = try! store.savePolicy(full, expectedRevision: saved.revision)
        check(keepAuto.policy.defaultBehavior == full.defaultBehavior, "an already confirmed explicit auto choice is saved as chosen")
        let absentSaved = try! store.savePolicy(.defaults, expectedRevision: keepAuto.revision)
        check(fileObject(active(dir))?["policy"] != nil && (fileObject(active(dir))?["policy"] as? [String: Any])?["defaultBehavior"] == nil && absentSaved.policy.defaultBehavior == nil, "absent defaults stay absent after save")
        let builtInSaved = try! store.savePolicy(explicit, expectedRevision: absentSaved.revision)
        check((fileObject(active(dir))?["policy"] as? [String: Any])?["defaultBehavior"] != nil && builtInSaved.policy.defaultBehavior == NativeBehavior.builtIn, "explicit built-in stays present after save")
        check(outcome { try store.savePolicy(full, expectedRevision: absentSaved.revision) } == "stale-settings" && (try? store.readSnapshot())?.revision == builtInSaved.revision, "stale default save leaves stored data")

        let importDir = makeDirectory()
        let importStore = NativePolicyStore(directory: importDir)
        let candidate = try! importStore.stageImport(decodePolicy(polWithDefaults(behaviorJSON(trigger: "focus", mode: "auto", approved: true, pw: true, tel: true, style: "neutral"))), sourceProfile: "default")
        check(candidate.policy.defaultBehavior?.mode == "auto", "staged candidate keeps the observed value")
        let adopted = try! importStore.adoptPending(candidateId: candidate.candidateId, hash: candidate.hash, sourceProfile: "default", expectedRevision: nil)
        check(adopted.policy.scopeConfirmed && adopted.policy.defaultBehavior == NativeBehavior(trigger: "focus", mode: "confirm", autoApproved: false, fillPassword: false, fillTel: false, nameStyle: "neutral"), "import sanitizes defaults and never re-arms auto, password or phone")
        let noDefaults = try! NativePolicyStore(directory: makeDirectory()).savePolicy(.defaults, expectedRevision: nil)
        check(noDefaults.policy.defaultBehavior == nil, "import and save paths never invent defaults")

        let oldDir = makeDirectory()
        writeOldFalse(oldDir, excluded: ["https://blocked.example.org"], overrides: [])
        var oldSnapshot = fileObject(active(oldDir))!
        var oldPolicy = oldSnapshot["policy"] as! [String: Any]
        oldPolicy["defaultBehavior"] = ["trigger": "focus", "mode": "auto", "autoApproved": true, "fillPassword": true, "fillTel": true, "nameStyle": "female"] as [String: Any]
        oldSnapshot["policy"] = oldPolicy
        writeObject(oldSnapshot, to: active(oldDir))
        let prepared = try! NativePolicyStore(directory: oldDir).prepareForApp()
        check(prepared.policy.scopeConfirmed && prepared.policy.defaultBehavior == NativeBehavior(trigger: "focus", mode: "confirm", autoApproved: false, fillPassword: false, fillTel: false, nameStyle: "female"), "prepareForApp sanitizes old unconfirmed defaults")

        let corruptDir = makeDirectory()
        let corruptStore = NativePolicyStore(directory: corruptDir)
        let base = try! corruptStore.savePolicy(.defaults, expectedRevision: nil)
        var corrupt = fileObject(active(corruptDir))!
        var corruptPolicy = corrupt["policy"] as! [String: Any]
        corruptPolicy["defaultBehavior"] = NSNull()
        corrupt["policy"] = corruptPolicy
        writeObject(corrupt, to: active(corruptDir))
        let corruptBytes = bytes(active(corruptDir))
        check(outcome { try corruptStore.readSnapshot() } == "native-invalid-settings", "null defaultBehavior on disk fails closed")
        check(outcome { try corruptStore.savePolicy(.defaults, expectedRevision: base.revision) } == "stale-settings" && bytes(active(corruptDir)) == corruptBytes, "malformed defaults are never overwritten")
    }
}
