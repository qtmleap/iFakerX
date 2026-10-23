import Foundation

enum KeyboardEnvironment {
    static let appGroup = "group.jp.qleap.ifakerx"

    static var resources: URL {
        Bundle.main.resourceURL!.appendingPathComponent("KeyboardData")
    }

    static var aliasStore: ReadOnlyAliasStore {
        ReadOnlyAliasStore(directory: FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup))
    }

    static func localized(_ key: String) -> String {
        NSLocalizedString(key, tableName: nil, bundle: .main, value: key, comment: "")
    }
}
