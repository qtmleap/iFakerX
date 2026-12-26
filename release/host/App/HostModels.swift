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

/// What the one primary button of a guide page does.
enum HostGuideAction {
    case next, finish, openSettings, confirmManually

    var title: String {
        switch self {
        case .next: return HostStrings.text("guide-continue")
        case .finish: return HostStrings.text("get-started")
        case .openSettings: return HostStrings.text("open-safari-settings")
        case .confirmManually: return HostStrings.text("guide-done")
        }
    }
}

enum HostGuideStep: Int, CaseIterable {
    case welcome, setup

    /// Setup never blocks: it opens Safari settings until the extension is seen enabled, or trusts the user where that cannot be observed.
    func action(extensionStatus: HostExtensionStatus, canCheckState: Bool) -> HostGuideAction {
        guard self == .setup else { return .next }
        if extensionStatus.isEnabled { return .finish }
        return canCheckState ? .openSettings : .confirmManually
    }
}

enum HostSettingsDestination: String, CaseIterable, Hashable {
    case siteBehavior, about
}

enum HostSettingsLayout {
    static let sidebarWidth = 320.0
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
        case .disabled: return HostStrings.text("extension-disabled")
        case .unknown, .failed: return HostStrings.text("home-check-settings")
        }
    }

    var homeSubtitle: String {
        switch self {
        case .checking: return HostStrings.text("home-subtitle-checking")
        case .enabled: return HostStrings.text("home-subtitle-enabled")
        case .disabled: return HostStrings.text("home-subtitle-disabled")
        case .unknown, .failed: return HostStrings.text("home-subtitle-unknown")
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

    var subtitle: String {
        switch self {
        case .safari(let status): return status.homeSubtitle
        case .settingsAttention: return HostStrings.text("home-subtitle-attention")
        }
    }

    var isEnabled: Bool { self == .safari(.enabled) }
    var isChecking: Bool { self == .safari(.checking) }
}

struct HostNavigation {
    private(set) var completed: Bool
    private(set) var step: HostGuideStep?
    var tab: HostTab = .home
    private var settingsPending = false

    init(completed: Bool) {
        self.completed = completed
        step = completed ? nil : .welcome
    }

    mutating func advance() {
        guard let step else { return }
        if let next = HostGuideStep(rawValue: step.rawValue + 1) {
            self.step = next
        } else {
            finish()
        }
    }

    /// Leaves the guide from any page without claiming that Safari is set up. A replay only closes.
    mutating func deferSetup() {
        guard step != nil else { return }
        if completed { step = nil } else { finish() }
    }

    private mutating func finish() {
        completed = true
        step = nil
        tab = settingsPending ? .settings : .home
        settingsPending = false
    }

    mutating func selectStep(_ selected: HostGuideStep) {
        guard step != nil else { return }
        step = selected
    }

    mutating func showGuide() {
        guard completed else { return }
        step = .welcome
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
