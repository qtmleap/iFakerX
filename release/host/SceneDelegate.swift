import Foundation

#if canImport(UIKit)
import UIKit

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private var pendingURL: URL?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: windowScene)
        window.rootViewController = ViewController()
        self.window = window
        window.makeKeyAndVisible()
        if let context = connectionOptions.urlContexts.first(where: { HostAppLink.isSettings($0.url) }) {
            open(context.url)
        }
    }

    func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
        if let context = contexts.first(where: { HostAppLink.isSettings($0.url) }) { open(context.url) }
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        if let pendingURL { open(pendingURL) }
    }

    private func open(_ url: URL) {
        guard HostAppLink.isSettings(url) else { return }
        guard let controller = window?.rootViewController as? ViewController else { pendingURL = url; return }
        pendingURL = nil
        controller.openAppURL(url)
    }
}
#endif
