import Foundation

enum HostStrings {
    static func text(_ key: String, bundle: Bundle = .main, preferredLanguages: [String] = Locale.preferredLanguages) -> String {
        let language = Bundle.preferredLocalizations(from: ["en", "ja"], forPreferences: preferredLanguages).first ?? "en"
        guard let path = bundle.path(forResource: language, ofType: "lproj"), let localized = Bundle(path: path) else { return key }
        return localized.localizedString(forKey: key, value: key, table: nil)
    }
}

enum HostTab: String {
    case home, whitelist, settings
}

enum HostGuideStep: Int, CaseIterable {
    case intro, extensionSettings, sitePermission

    func canAdvance(extensionStatus: HostExtensionStatus, canCheckState: Bool, manualConfirmed: Bool) -> Bool {
        guard self == .extensionSettings else { return true }
        return canCheckState ? extensionStatus.isEnabled : extensionStatus == .unknown && manualConfirmed
    }

    /// Setup can wait whenever Safari reports that the extension is off or its state is unavailable.
    func canSkipFallback(extensionStatus: HostExtensionStatus, canCheckState: Bool) -> Bool {
        self == .extensionSettings && canCheckState && [.disabled, .failed].contains(extensionStatus)
    }
}

enum HostSettingsDestination: String, CaseIterable, Hashable {
    case siteBehavior, about
}

enum HostSettingsLayout {
    static let sidebarWidth = 320.0

    static func usesColumns(availableWidth: Double, regular: Bool) -> Bool {
        regular && availableWidth.isFinite && availableWidth >= sidebarWidth + 400
    }
}

enum HostAppearance: String, CaseIterable {
    case system = "システム", light = "ライト", dark = "ダーク"
    var title: String {
        switch self {
        case .system: return HostStrings.text("appearance-system")
        case .light: return HostStrings.text("appearance-light")
        case .dark: return HostStrings.text("appearance-dark")
        }
    }
}

enum HostExtensionStatus {
    case checking, enabled, disabled, unknown, failed

    var homeTitle: String {
        switch self {
        case .checking: return HostStrings.text("extension-checking")
        case .enabled: return HostStrings.text("home-on")
        case .disabled: return HostStrings.text("home-off")
        case .unknown, .failed: return HostStrings.text("home-check-settings")
        }
    }

    var homeSymbol: String {
        switch self {
        case .checking: return "ellipsis.circle"
        case .enabled: return "checkmark.circle.fill"
        case .disabled: return "power.circle"
        case .unknown, .failed: return "questionmark.circle"
        }
    }

    var isEnabled: Bool { self == .enabled }

    var title: String {
        switch self {
        case .checking: return HostStrings.text("extension-checking")
        case .enabled: return HostStrings.text("extension-enabled")
        case .disabled: return HostStrings.text("extension-disabled")
        case .unknown: return HostStrings.text("extension-unknown")
        case .failed: return HostStrings.text("extension-failed")
        }
    }
}

/// What Home may claim: the observed Safari state, or that the app settings behind it need attention.
enum HostHomeState: Equatable {
    case safari(HostExtensionStatus), settingsAttention

    init(extensionStatus: HostExtensionStatus, settingsReady: Bool) {
        self = settingsReady || extensionStatus == .checking ? .safari(extensionStatus) : .settingsAttention
    }

    var title: String {
        switch self {
        case .safari(let status): return status.homeTitle
        case .settingsAttention: return HostStrings.text("home-settings-attention")
        }
    }

    var symbol: String {
        switch self {
        case .safari(let status): return status.homeSymbol
        case .settingsAttention: return "exclamationmark.triangle.fill"
        }
    }

    var isEnabled: Bool { self == .safari(.enabled) }
}

struct HostNavigation {
    private(set) var completed: Bool
    private(set) var step: HostGuideStep?
    var tab: HostTab = .home
    private var settingsPending = false

    init(completed: Bool) {
        self.completed = completed
        step = completed ? nil : .intro
    }

    mutating func advance(allowed: Bool = true) {
        guard allowed, let step else { return }
        if let next = HostGuideStep(rawValue: step.rawValue + 1) {
            self.step = next
        } else {
            completed = true
            self.step = nil
            tab = settingsPending ? .settings : .home
            settingsPending = false
        }
    }

    mutating func skipGuideFallback(allowed: Bool) {
        guard allowed, step == .extensionSettings else { return }
        let wasCompleted = completed
        completed = true
        step = nil
        if !wasCompleted {
            tab = settingsPending ? .settings : .home
            settingsPending = false
        }
    }

    mutating func back() {
        guard let step, let previous = HostGuideStep(rawValue: step.rawValue - 1) else { return }
        self.step = previous
    }

    var guidePath: [HostGuideStep] {
        guard let step, step != .intro else { return [] }
        return HostGuideStep.allCases.filter { $0.rawValue > 0 && $0.rawValue <= step.rawValue }
    }

    mutating func setGuidePath(_ path: [HostGuideStep]) {
        guard step != nil, path.count <= guidePath.count,
              Array(guidePath.prefix(path.count)) == path else { return }
        step = path.last ?? .intro
    }

    mutating func showGuide() {
        guard completed else { return }
        step = .intro
    }

    mutating func closeGuide() {
        guard completed else { return }
        step = nil
    }

    mutating func openSettings() {
        guard completed else { settingsPending = true; return }
        step = nil
        tab = .settings
    }
}
