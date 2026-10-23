import Foundation

@main
struct ProbeTests {
    static func main() {
        var calls = 0
        let launch = { () -> [String: Any] in
            calls += 1
            return ["accepted": false, "stage": "launch-returned"]
        }
        let valid: [String: Any] = ["channel": "ifakerx-private-launch-probe", "action": "open-own-app", "version": 1]
        var invalid = valid
        invalid["bundleId"] = "com.apple.Preferences"
        precondition(PrivateLaunchProbe.response(to: invalid, launch: launch) == nil)
        invalid = valid
        invalid["action"] = "other"
        precondition(PrivateLaunchProbe.response(to: invalid, launch: launch) == nil)
        invalid = valid
        invalid["version"] = true
        precondition(PrivateLaunchProbe.response(to: invalid, launch: launch) == nil)
        precondition(calls == 0)
        let result = PrivateLaunchProbe.response(to: valid, launch: launch)
        precondition(calls == 1)
        precondition(result?["accepted"] as? Bool == false)
        print("Private launch schema: 4 checks passed")
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        precondition(PrivateSettingsIntent.enqueue(directory: directory, now: 100))
        precondition(PrivateSettingsIntent.consume(directory: directory, now: 105))
        precondition(!PrivateSettingsIntent.consume(directory: directory, now: 105))
        precondition(PrivateSettingsIntent.enqueue(directory: directory, now: 100))
        precondition(!PrivateSettingsIntent.consume(directory: directory, now: 111))
        precondition(PrivateSettingsIntent.enqueue(directory: directory, now: 100))
        precondition(!PrivateSettingsIntent.consume(directory: directory, now: 99))
        precondition(!PrivateSettingsIntent.consume(directory: directory, now: 101))
        print("Settings intent: consume once, expiry and future rejection passed")
    }
}
