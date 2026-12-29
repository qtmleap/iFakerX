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
    case next, finish, openSettings, viewSteps, confirmManually

    var title: String {
        switch self {
            case .next: HostStrings.text("guide-continue")
            case .finish: HostStrings.text("get-started")
            case .openSettings: HostStrings.text("open-safari-settings")
            case .viewSteps: HostStrings.text("view-settings-guide")
            case .confirmManually: HostStrings.text("guide-done")
        }
    }
}

enum HostGuideStep: Int, CaseIterable {
    case welcome, setup

    /// Setup never blocks. It leads to Safari settings until the extension is seen enabled, and shows the steps where Safari cannot report that.
    func action(extensionStatus: HostExtensionStatus, canCheckState: Bool) -> HostGuideAction {
        guard self == .setup else { return .next }
        if extensionStatus.isEnabled { return .finish }
        guard canCheckState else { return .viewSteps }
        return extensionStatus == .unknown ? .confirmManually : .openSettings
    }

    /// Where Safari cannot report its state, the user may say that setup is done. This is never the main action.
    func offersManualConfirmation(canCheckState: Bool) -> Bool { self == .setup && !canCheckState }
}

enum HostSettingsDestination: String, CaseIterable, Hashable {
    case siteBehavior, about
    #if IFAKERX_HME_PUBLIC || (DEBUG && IFAKERX_HME_EXPERIMENT)
    case hme
    #endif
}

enum HostSettingsLayout {
    static let sidebarWidth = 320.0
}

enum HostAppearance: String, CaseIterable {
    case system = "システム", light = "ライト", dark = "ダーク"
    var title: String {
        switch self {
            case .system: HostStrings.text("appearance-system")
            case .light: HostStrings.text("appearance-light")
            case .dark: HostStrings.text("appearance-dark")
        }
    }
}

enum HostExtensionStatus {
    case checking, enabled, disabled, unknown, failed

    var homeTitle: String {
        switch self {
            case .checking: HostStrings.text("extension-checking")
            case .enabled: HostStrings.text("home-on")
            case .disabled: HostStrings.text("extension-disabled")
            case .unknown, .failed: HostStrings.text("home-check-settings")
        }
    }

    var homeSubtitle: String {
        switch self {
            case .checking: HostStrings.text("home-subtitle-checking")
            case .enabled: HostStrings.text("home-subtitle-enabled")
            case .disabled: HostStrings.text("home-subtitle-disabled")
            case .unknown, .failed: HostStrings.text("home-subtitle-unknown")
        }
    }

    var homeSymbol: String {
        switch self {
            case .checking: "ellipsis.circle"
            case .enabled: "checkmark.circle.fill"
            case .disabled: "power.circle"
            case .unknown, .failed: "questionmark.circle"
        }
    }

    var isEnabled: Bool { self == .enabled }

    var title: String {
        switch self {
            case .checking: HostStrings.text("extension-checking")
            case .enabled: HostStrings.text("extension-enabled")
            case .disabled: HostStrings.text("extension-disabled")
            case .unknown: HostStrings.text("extension-unknown")
            case .failed: HostStrings.text("extension-failed")
        }
    }
}

/// What is known about the stored settings that Safari fills with.
enum HostSettingsState: Equatable {
    case ready
    /// A refused save or a busy store. The stored settings may still be in use, so nothing is claimed about filling.
    case reloadNeeded
    /// Reading the store failed or found no usable settings, so filling is stopped.
    case unavailable

    /// Conflicts, busy stores and ambiguous preparation/IO errors do not prove that stored runtime settings are unusable.
    private static let nonStopped: Set<String> = [
        "native-busy", "stale-settings", "native-already-active", "migration-stale", "migration-missing", "native-unavailable",
    ]

    init(isLoaded: Bool, errorCode: String?) {
        if isLoaded { self = errorCode == nil ? .ready : .reloadNeeded }
        else { self = errorCode.map(Self.nonStopped.contains) == true ? .reloadNeeded : .unavailable }
    }
}

/// What Home may claim: the observed Safari state, or that the app settings behind it need attention.
enum HostHomeState: Equatable {
    case safari(HostExtensionStatus), settingsReloadNeeded, settingsAttention

    init(extensionStatus: HostExtensionStatus, settingsState: HostSettingsState) {
        switch settingsState {
            case _ where extensionStatus == .checking: self = .safari(.checking)
            case .ready: self = .safari(extensionStatus)
            case .reloadNeeded: self = .settingsReloadNeeded
            case .unavailable: self = .settingsAttention
        }
    }

    var title: String {
        switch self {
            case let .safari(status): status.homeTitle
            case .settingsReloadNeeded: HostStrings.text("home-settings-reload")
            case .settingsAttention: HostStrings.text("home-settings-attention")
        }
    }

    var symbol: String {
        switch self {
            case let .safari(status): status.homeSymbol
            case .settingsReloadNeeded: "arrow.clockwise.circle"
            case .settingsAttention: "exclamationmark.triangle.fill"
        }
    }

    var subtitle: String {
        switch self {
            case let .safari(status): status.homeSubtitle
            case .settingsReloadNeeded: HostStrings.text("home-subtitle-reload")
            case .settingsAttention: HostStrings.text("home-subtitle-attention")
        }
    }

    var isEnabled: Bool { self == .safari(.enabled) }
    var isChecking: Bool { self == .safari(.checking) }
    var needsReload: Bool { self == .settingsReloadNeeded || self == .settingsAttention }
    /// Only an observed problem is a warning. A state Safari cannot report stays neutral.
    var isWarning: Bool { needsReload || self == .safari(.disabled) || self == .safari(.failed) }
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

    /// Completes the guide from its last action, or when the user says that setup is done.
    mutating func finish() {
        guard step != nil else { return }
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
