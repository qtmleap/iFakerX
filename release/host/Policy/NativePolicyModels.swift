import Foundation

private let nativeMaxEntries = 100
private let nativeTriggers: Set<String> = ["manual", "focus", "load"]
private let nativeModes: Set<String> = ["confirm", "auto"]
private let nativeNameStyles: Set<String> = ["any", "male", "female", "neutral"]

struct NativePasswordPolicy: Codable, Equatable {
    static let lengthRange = 8 ... 128
    static let builtIn = NativePasswordPolicy()

    var length: Int
    var digits: Bool
    var lowercase: Bool
    var uppercase: Bool
    var symbols: Bool

    init(length: Int = 32, digits: Bool = true, lowercase: Bool = true, uppercase: Bool = true, symbols: Bool = true) {
        self.length = length
        self.digits = digits
        self.lowercase = lowercase
        self.uppercase = uppercase
        self.symbols = symbols
    }

    init(from decoder: Decoder) throws {
        let container = try nativeStrictContainer(decoder, required: ["length", "digits", "lowercase", "uppercase", "symbols"])
        length = try nativeWholeNumber(container, "length")
        digits = try container.decode(Bool.self, forKey: NativePolicyKey("digits"))
        lowercase = try container.decode(Bool.self, forKey: NativePolicyKey("lowercase"))
        uppercase = try container.decode(Bool.self, forKey: NativePolicyKey("uppercase"))
        symbols = try container.decode(Bool.self, forKey: NativePolicyKey("symbols"))
        guard isValid else { throw DecodingError.dataCorrupted(DecodingError.Context(codingPath: decoder.codingPath, debugDescription: "passwordPolicy")) }
    }

    var hasClass: Bool { digits || lowercase || uppercase || symbols }
    var isValid: Bool { Self.lengthRange.contains(length) && hasClass }

    func validated() throws -> NativePasswordPolicy {
        guard isValid else { throw NativePolicyError("native-invalid-settings") }
        return self
    }
}

private func nativeOptionalPasswordPolicy(_ container: KeyedDecodingContainer<NativePolicyKey>) throws -> NativePasswordPolicy? {
    container.contains(NativePolicyKey("passwordPolicy"))
        ? try container.decode(NativePasswordPolicy.self, forKey: NativePolicyKey("passwordPolicy")) : nil
}

struct NativeSiteOverride: Codable, Equatable {
    var origin: String
    var trigger: String
    var mode: String
    var autoApproved: Bool
    var fillPassword: Bool
    var fillTel: Bool
    var nameStyle: String
    var passwordPolicy: NativePasswordPolicy?

    init(origin: String, trigger: String = "load", mode: String = "confirm", autoApproved: Bool = false,
         fillPassword: Bool = false, fillTel: Bool = false, nameStyle: String = "any", passwordPolicy: NativePasswordPolicy? = nil)
    {
        self.origin = origin
        self.trigger = trigger
        self.mode = mode
        self.autoApproved = autoApproved
        self.fillPassword = fillPassword
        self.fillTel = fillTel
        self.nameStyle = nameStyle
        self.passwordPolicy = passwordPolicy
    }

    init(from decoder: Decoder) throws {
        let container = try nativeStrictContainer(decoder, required: ["origin", "trigger", "mode", "autoApproved", "fillPassword", "fillTel", "nameStyle"],
                                                  optional: ["passwordPolicy"])
        origin = try container.decode(String.self, forKey: NativePolicyKey("origin"))
        trigger = try container.decode(String.self, forKey: NativePolicyKey("trigger"))
        mode = try container.decode(String.self, forKey: NativePolicyKey("mode"))
        autoApproved = try container.decode(Bool.self, forKey: NativePolicyKey("autoApproved"))
        fillPassword = try container.decode(Bool.self, forKey: NativePolicyKey("fillPassword"))
        fillTel = try container.decode(Bool.self, forKey: NativePolicyKey("fillTel"))
        nameStyle = try container.decode(String.self, forKey: NativePolicyKey("nameStyle"))
        passwordPolicy = try nativeOptionalPasswordPolicy(container)
    }

    func validated() throws -> NativeSiteOverride {
        let failure = NativePolicyError("native-invalid-settings")
        guard nativeTriggers.contains(trigger), nativeModes.contains(mode), nativeNameStyles.contains(nameStyle) else { throw failure }
        let effectiveMode = trigger == "manual" ? "confirm" : mode
        if effectiveMode == "auto" && !autoApproved { throw failure }
        return try NativeSiteOverride(origin: NativeOrigin.normalize(origin), trigger: trigger, mode: effectiveMode,
                                      autoApproved: effectiveMode == "auto", fillPassword: fillPassword, fillTel: fillTel, nameStyle: nameStyle,
                                      passwordPolicy: passwordPolicy?.validated())
    }
}

struct NativeBehavior: Codable, Equatable {
    var trigger: String
    var mode: String
    var autoApproved: Bool
    var fillPassword: Bool
    var fillTel: Bool
    var nameStyle: String
    var passwordPolicy: NativePasswordPolicy?

    static let builtIn = NativeBehavior()

    init(trigger: String = "load", mode: String = "confirm", autoApproved: Bool = false,
         fillPassword: Bool = false, fillTel: Bool = false, nameStyle: String = "any", passwordPolicy: NativePasswordPolicy? = nil)
    {
        self.trigger = trigger
        self.mode = mode
        self.autoApproved = autoApproved
        self.fillPassword = fillPassword
        self.fillTel = fillTel
        self.nameStyle = nameStyle
        self.passwordPolicy = passwordPolicy
    }

    init(from decoder: Decoder) throws {
        let container = try nativeStrictContainer(decoder, required: ["trigger", "mode", "autoApproved", "fillPassword", "fillTel", "nameStyle"],
                                                  optional: ["passwordPolicy"])
        trigger = try container.decode(String.self, forKey: NativePolicyKey("trigger"))
        mode = try container.decode(String.self, forKey: NativePolicyKey("mode"))
        autoApproved = try container.decode(Bool.self, forKey: NativePolicyKey("autoApproved"))
        fillPassword = try container.decode(Bool.self, forKey: NativePolicyKey("fillPassword"))
        fillTel = try container.decode(Bool.self, forKey: NativePolicyKey("fillTel"))
        nameStyle = try container.decode(String.self, forKey: NativePolicyKey("nameStyle"))
        passwordPolicy = try nativeOptionalPasswordPolicy(container)
    }

    func validated() throws -> NativeBehavior {
        let failure = NativePolicyError("native-invalid-settings")
        guard trigger == "load" || trigger == "focus", nativeModes.contains(mode), nativeNameStyles.contains(nameStyle) else { throw failure }
        if mode == "auto" && !autoApproved { throw failure }
        return try NativeBehavior(trigger: trigger, mode: mode, autoApproved: mode == "auto",
                                  fillPassword: fillPassword, fillTel: fillTel, nameStyle: nameStyle,
                                  passwordPolicy: passwordPolicy?.validated())
    }

    func unarmed() -> NativeBehavior {
        NativeBehavior(trigger: trigger, mode: "confirm", autoApproved: false, fillPassword: false, fillTel: false, nameStyle: nameStyle,
                       passwordPolicy: passwordPolicy)
    }
}

struct NativePolicy: Codable, Equatable {
    var version: Int
    var scopeConfirmed: Bool
    var excludedOrigins: [String]
    var siteOverrides: [NativeSiteOverride]
    var defaultBehavior: NativeBehavior?

    static let defaults = NativePolicy()

    init(version: Int = 3, scopeConfirmed: Bool = true, excludedOrigins: [String] = [], siteOverrides: [NativeSiteOverride] = [],
         defaultBehavior: NativeBehavior? = nil)
    {
        self.version = version
        self.scopeConfirmed = scopeConfirmed
        self.excludedOrigins = excludedOrigins
        self.siteOverrides = siteOverrides
        self.defaultBehavior = defaultBehavior
    }

    init(from decoder: Decoder) throws {
        let container = try nativeStrictContainer(decoder, required: ["version", "scopeConfirmed", "excludedOrigins", "siteOverrides"],
                                                  optional: ["defaultBehavior"])
        version = try nativeWholeNumber(container, "version")
        scopeConfirmed = try container.decode(Bool.self, forKey: NativePolicyKey("scopeConfirmed"))
        excludedOrigins = try container.decode([String].self, forKey: NativePolicyKey("excludedOrigins"))
        siteOverrides = try container.decode([NativeSiteOverride].self, forKey: NativePolicyKey("siteOverrides"))
        defaultBehavior = container.contains(NativePolicyKey("defaultBehavior"))
            ? try container.decode(NativeBehavior.self, forKey: NativePolicyKey("defaultBehavior")) : nil
    }

    var effectiveDefaultBehavior: NativeBehavior {
        let saved = defaultBehavior ?? .builtIn
        return scopeConfirmed ? saved : saved.unarmed()
    }

    func validated() throws -> NativePolicy {
        let failure = NativePolicyError("native-invalid-settings")
        guard version == 3, excludedOrigins.count <= nativeMaxEntries, siteOverrides.count <= nativeMaxEntries else { throw failure }
        let origins = try excludedOrigins.map { try NativeOrigin.normalize($0) }
        guard Set(origins).count == origins.count else { throw failure }
        let overrides = try siteOverrides.map { try $0.validated() }
        guard Set(overrides.map(\.origin)).count == overrides.count else { throw failure }
        let behavior = try defaultBehavior.map { try $0.validated() }
        return NativePolicy(version: 3, scopeConfirmed: scopeConfirmed, excludedOrigins: origins, siteOverrides: overrides,
                            defaultBehavior: behavior)
    }

    func unconfirmedSanitized() -> NativePolicy {
        guard !scopeConfirmed else { return self }
        var policy = self
        policy.siteOverrides = siteOverrides.map {
            NativeSiteOverride(origin: $0.origin, trigger: $0.trigger, mode: "confirm", autoApproved: false,
                               fillPassword: false, fillTel: false, nameStyle: $0.nameStyle, passwordPolicy: $0.passwordPolicy)
        }
        policy.defaultBehavior = defaultBehavior?.unarmed()
        return policy
    }

    func importSanitized() throws -> NativePolicy {
        var policy = try validated()
        policy.scopeConfirmed = false
        policy = policy.unconfirmedSanitized()
        policy.scopeConfirmed = true
        return try policy.validated()
    }
}
