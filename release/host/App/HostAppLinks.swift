import Foundation

enum HostAppLink {
    static func isSettings(_ url: URL) -> Bool {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return false }
        return components.scheme?.lowercased() == "jp.qleap.ifakerx" && components.host?.lowercased() == "settings" &&
            components.percentEncodedPath.isEmpty && components.user == nil && components.password == nil &&
            components.port == nil && components.query == nil && components.fragment == nil
    }
}

#if canImport(UIKit)
import Combine

@MainActor
final class HostAppLinks: ObservableObject {
    @Published private(set) var settingsRequests = 0

    func open(_ url: URL) {
        guard HostAppLink.isSettings(url) else { return }
        settingsRequests += 1
    }
}
#endif
