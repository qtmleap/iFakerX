import Foundation

#if canImport(UIKit)
import UIKit
import WebKit
import SwiftUI
import SafariServices
import Combine

class ViewController: UIViewController {
    @IBOutlet var webView: WKWebView!
    let appLinks = HostAppLinks()

    override func viewDidLoad() {
        super.viewDidLoad()
        webView.removeFromSuperview()
        webView = nil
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
            host.view.bottomAnchor.constraint(equalTo: view.bottomAnchor)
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

    static var canCheckState: Bool {
        if #available(iOS 26.2, *) { return true }
        return false
    }

    func refresh() {
        revision += 1
        let requestRevision = revision
        guard #available(iOS 26.2, *) else { status = .unknown; return }
        status = .checking
        SFSafariExtensionManager.getStateOfExtension(withIdentifier: "__EXTENSION_BUNDLE_IDENTIFIER__") { [weak self] state, error in
            Task { @MainActor [weak self] in
                guard let self, self.revision == requestRevision else { return }
                if error != nil || state == nil { self.status = .failed }
                else { self.status = state!.isEnabled ? .enabled : .disabled }
            }
        }
    }

    func openSettings() {
        guard #available(iOS 26.2, *) else { showSettingsHelp = true; return }
        SFSafariSettings.openExtensionsSettings(forIdentifiers: ["__EXTENSION_BUNDLE_IDENTIFIER__"]) { [weak self] error in
            Task { @MainActor in if error != nil { self?.showSettingsHelp = true } }
        }
    }
}
#endif
