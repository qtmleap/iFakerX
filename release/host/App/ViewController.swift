import Foundation

#if canImport(UIKit)
import Combine
import SafariServices
import SwiftUI
import UIKit

class ViewController: UIViewController {
    let appLinks = HostAppLinks()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.tintColor = UIColor(HostTheme.accent)
        applyAppearance(UserDefaults.standard.string(forKey: "hostAppearance") ?? HostAppearance.system.rawValue)
        let host = UIHostingController(rootView: HostRootView(appLinks: appLinks, onAppearanceChange: { [weak self] value in
            self?.applyAppearance(value)
        }))
        addChild(host)
        host.view.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(host.view)
        NSLayoutConstraint.activate([
            host.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            host.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            host.view.topAnchor.constraint(equalTo: view.topAnchor),
            host.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])
        host.didMove(toParent: self)
    }

    func openAppURL(_ url: URL) {
        appLinks.open(url)
    }

    private func applyAppearance(_ value: String) {
        switch HostAppearance(rawValue: value) ?? .system {
            case .system: overrideUserInterfaceStyle = .unspecified
            case .light: overrideUserInterfaceStyle = .light
            case .dark: overrideUserInterfaceStyle = .dark
        }
    }
}

@MainActor
final class HostSafariState: ObservableObject {
    @Published private(set) var status: HostExtensionStatus = .checking
    @Published var showSettingsHelp = false
    private var revision = 0
    private static var extensionIdentifier: String? {
        guard let value = Bundle.main.object(forInfoDictionaryKey: "IFakerXExtensionBundleIdentifier") as? String, !value.isEmpty else { return nil }
        return value
    }

    static var canCheckState: Bool {
        if #available(iOS 26.2, *) { return true }
        return false
    }

    func refresh() {
        revision += 1
        let requestRevision = revision
        guard #available(iOS 26.2, *) else { status = .unknown; return }
        guard let identifier = Self.extensionIdentifier else { status = .failed; return }
        status = .checking
        SFSafariExtensionManager.getStateOfExtension(withIdentifier: identifier) { [weak self] state, error in
            Task { @MainActor [weak self] in
                guard let self, revision == requestRevision else { return }
                if error != nil || state == nil { status = .failed }
                else { status = state!.isEnabled ? .enabled : .disabled }
            }
        }
    }

    func openSettings() {
        guard #available(iOS 26.2, *), let identifier = Self.extensionIdentifier else { showSettingsHelp = true; return }
        SFSafariSettings.openExtensionsSettings(forIdentifiers: [identifier]) { [weak self] error in
            Task { @MainActor in if error != nil { self?.showSettingsHelp = true } }
        }
    }
}
#endif
