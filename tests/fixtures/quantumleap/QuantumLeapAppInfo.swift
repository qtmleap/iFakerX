// The declarations of QuantumLeapAppInfo 1.6.0 that the app uses, with their real signatures. CI builds against the package itself.
import Foundation

public struct AppInfo: Sendable {
    public let version: String?
    public let build: String?

    public init(bundle _: Bundle = .main) {
        version = nil
        build = nil
    }
}
