import Foundation

#if DEBUG && IFAKERX_PRIVATE_LAUNCH_PROBE
enum PrivateSettingsIntent {
    static let directory = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.jp.qleap.ifakerx")?
        .appendingPathComponent("Library/PrivateLaunchProbe", isDirectory: true)

    static func enqueue(directory: URL, now: TimeInterval) -> Bool {
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let bytes = try JSONSerialization.data(withJSONObject: ["requestID": UUID().uuidString, "createdAt": now])
            try bytes.write(to: directory.appendingPathComponent("intent.json"), options: .atomic)
            return true
        } catch { return false }
    }

    static func consume(directory: URL, now: TimeInterval) -> Bool {
        let file = directory.appendingPathComponent("intent.json")
        guard let bytes = try? Data(contentsOf: file) else { return false }
        do { try FileManager.default.removeItem(at: file) } catch { return false }
        guard let value = (try? JSONSerialization.jsonObject(with: bytes)) as? [String: Any],
              let identifier = value["requestID"] as? String, UUID(uuidString: identifier) != nil,
              let createdAt = value["createdAt"] as? TimeInterval,
              now >= createdAt, now - createdAt <= 10 else { return false }
        if let report = try? JSONSerialization.data(withJSONObject: ["requestID": identifier, "sceneActivatedAt": now]) {
            try? report.write(to: directory.appendingPathComponent("activation.json"), options: .atomic)
        }
        return true
    }

    static func clear(directory: URL) {
        try? FileManager.default.removeItem(at: directory.appendingPathComponent("intent.json"))
    }
}
#endif
