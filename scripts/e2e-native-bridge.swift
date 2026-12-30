import Foundation

// Both native processes around the web extension, on the real stores. By default it is the extension handler, as a Chromium native
// messaging host. In the role of the app it changes the shared container from a process of its own.
let environment = ProcessInfo.processInfo.environment
let container = URL(fileURLWithPath: environment["IFAKERX_E2E_CONTAINER"]!, isDirectory: true)
let policyStore = NativePolicyStore(directory: container)
let hmeStore = NativeHmeStore(directory: container)

func editPolicy(_ change: (inout NativePolicy) -> Void) throws {
    let current = try policyStore.prepareForApp()
    var policy = current.policy
    change(&policy)
    _ = try policyStore.savePolicy(policy, expectedRevision: current.revision)
}

func runApp(_ command: String, _ value: String) throws {
    switch command {
        case "ask-on-focus": try editPolicy { $0.defaultBehavior = NativeBehavior(trigger: "focus", mode: "confirm") }
        case "exclude-site": try editPolicy { $0.excludedOrigins.append(value) }
        case "include-site": try editPolicy { policy in policy.excludedOrigins.removeAll { $0 == value } }
        case "select-alias":
            _ = try hmeStore.addAndSelect(value)
            _ = try hmeStore.setEnabled(true, expectedRevision: hmeStore.readPreferences().revision)
        case "exclude-alias-site": _ = try hmeStore.addExcludedOrigin(value, expectedRevision: hmeStore.readSiteRules().revision)
        default: throw HmeError("unknown-command")
    }
}

/// Native messaging frames are a 32-bit length in host byte order, then that many bytes of JSON.
func readFrame() throws -> [String: Any]? {
    guard let header = try FileHandle.standardInput.read(upToCount: 4), header.count == 4 else { return nil }
    let length = header.withUnsafeBytes { Int($0.loadUnaligned(as: UInt32.self)) }
    guard let body = try FileHandle.standardInput.read(upToCount: length), body.count == length else { return nil }
    return try JSONSerialization.jsonObject(with: body) as? [String: Any]
}

func writeFrame(_ message: [String: Any]) throws {
    let body = try JSONSerialization.data(withJSONObject: message)
    let header = withUnsafeBytes(of: UInt32(body.count)) { Data($0) }
    try FileHandle.standardOutput.write(contentsOf: header + body)
}

/// The test reads what left this process, so an exchange is recorded before it is answered.
func record(_ request: [String: Any], _ reply: [String: Any]) throws {
    let line = try JSONSerialization.data(withJSONObject: ["request": request, "reply": reply], options: [.withoutEscapingSlashes]) + Data("\n".utf8)
    let descriptor = open(environment["IFAKERX_E2E_TRANSCRIPT"]!, O_WRONLY | O_CREAT | O_APPEND | O_CLOEXEC, 0o600)
    try FileHandle(fileDescriptor: descriptor, closeOnDealloc: true).write(contentsOf: line)
}

if environment["IFAKERX_E2E_ROLE"] == "app" {
    do { try runApp(CommandLine.arguments[1], CommandLine.arguments.count > 2 ? CommandLine.arguments[2] : "") } catch {
        try FileHandle.standardError.write(contentsOf: Data("\(error)\n".utf8))
        exit(1)
    }
} else {
    // The same choice between the bridges as in SafariWebExtensionHandler.swift.
    while let request = try readFrame() {
        let reply = request["channel"] as? String == "ifakerx-hme"
            ? NativeHmeBridge(store: hmeStore).response(to: request, sourceProfile: "default")
            : NativePolicyBridge(store: policyStore).response(to: request, sourceProfile: "default")
        try record(request, reply)
        try writeFrame(reply)
    }
}
