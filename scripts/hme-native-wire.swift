import Foundation

// Serves the real HME bridge over JSON lines. Lines with a "control" key change the store the way the app does.
let store = NativeHmeStore(directory: URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true))
let bridge = NativeHmeBridge(store: store)

func control(_ name: String, _ request: [String: Any]) throws -> [String: Any] {
    switch name {
        case "set-enabled":
            try store.setEnabled(request["enabled"] as! Bool, expectedRevision: store.readPreferences().revision).dictionary
        case "add-address":
            try ["revision": store.addAndSelect(request["address"] as! String).revision]
        case "replace-address":
            try ["revision": store.replaceSelectedAddress(request["address"] as! String, expectedRevision: store.readCatalog().revision).revision]
        case "add-excluded-origin":
            try store.addExcludedOrigin(request["origin"] as! String, expectedRevision: store.readSiteRules().revision).dictionary
        case "remove-excluded-origin":
            try store.removeExcludedOrigin(request["origin"] as! String, expectedRevision: store.readSiteRules().revision).dictionary
        default: throw HmeError("invalid-request")
    }
}

while let line = readLine() {
    let request = try JSONSerialization.jsonObject(with: Data(line.utf8)) as! [String: Any]
    let response = try (request["control"] as? String).map { try control($0, request) } ?? bridge.response(to: request, sourceProfile: "default")
    let bytes = try JSONSerialization.data(withJSONObject: response, options: [.sortedKeys, .withoutEscapingSlashes])
    print(String(data: bytes, encoding: .utf8)!)
    fflush(stdout)
}
