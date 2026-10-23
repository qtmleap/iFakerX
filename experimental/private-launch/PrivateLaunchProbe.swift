import Foundation
import CoreFoundation
#if os(iOS)
import ObjectiveC
#endif

#if DEBUG && IFAKERX_PRIVATE_LAUNCH_PROBE
enum PrivateLaunchProbe {
    static func response(to message: [String: Any], launch: () -> [String: Any] = launchOwnApp) -> [String: Any]? {
        guard Set(message.keys) == Set(["channel", "action", "version"]),
              message["channel"] as? String == "ifakerx-private-launch-probe",
              message["action"] as? String == "open-own-app",
              let version = message["version"] as? NSNumber,
              CFGetTypeID(version) != CFBooleanGetTypeID(), version == 1 else { return nil }
        let result = launch()
#if os(iOS)
        if let directory = PrivateSettingsIntent.directory {
            try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let report = result.merging(["time": Date().timeIntervalSince1970]) { current, _ in current }
            if let bytes = try? JSONSerialization.data(withJSONObject: report, options: [.sortedKeys]) {
                try? bytes.write(to: directory.appendingPathComponent("result.json"), options: .atomic)
            }
        }
#endif
        return result
    }

    private static func launchOwnApp() -> [String: Any] {
#if os(iOS)
        let factorySelector = NSSelectorFromString("defaultWorkspace")
        let openSelector = NSSelectorFromString("openApplicationWithBundleID:")
        guard let workspaceClass = NSClassFromString("LSApplicationWorkspace"),
              let factory = class_getClassMethod(workspaceClass, factorySelector),
              method_getNumberOfArguments(factory) == 2, encoding(factory, index: nil) == "@" else {
            return ["accepted": false, "stage": "workspace-unavailable"]
        }
        typealias Factory = @convention(c) (AnyClass, Selector) -> Unmanaged<AnyObject>?
        let getWorkspace = unsafeBitCast(method_getImplementation(factory), to: Factory.self)
        guard let workspace = getWorkspace(workspaceClass, factorySelector)?.takeUnretainedValue(),
              let instanceClass = object_getClass(workspace),
              let method = class_getInstanceMethod(instanceClass, openSelector),
              method_getNumberOfArguments(method) == 3,
              encoding(method, index: nil) == "B", encoding(method, index: 2) == "@" else {
            return ["accepted": false, "stage": "launch-signature-unavailable"]
        }
        typealias OpenApplication = @convention(c) (AnyObject, Selector, NSString) -> Bool
        let openApplication = unsafeBitCast(method_getImplementation(method), to: OpenApplication.self)
        guard let directory = PrivateSettingsIntent.directory,
              PrivateSettingsIntent.enqueue(directory: directory, now: Date().timeIntervalSince1970) else {
            return ["accepted": false, "stage": "settings-intent-unavailable"]
        }
        let accepted = openApplication(workspace, openSelector, "jp.qleap.ifakerx")
        if !accepted { PrivateSettingsIntent.clear(directory: directory) }
        return ["accepted": accepted, "stage": "launch-returned"]
#else
        return ["accepted": false, "stage": "requires-ios-device"]
#endif
    }

#if os(iOS)
    private static func encoding(_ method: Method, index: UInt32?) -> String? {
        guard let bytes = index.map({ method_copyArgumentType(method, $0) }) ?? method_copyReturnType(method) else { return nil }
        defer { free(bytes) }
        return String(cString: bytes)
    }
#endif
}
#endif
