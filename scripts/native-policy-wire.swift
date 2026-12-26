import Foundation

let directory = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let mode = CommandLine.arguments[2]
try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
let store = NativePolicyStore(directory: mode == "unavailable" ? nil : directory)
if mode == "active" || mode == "imported" || mode == "bad-echo" {
    var policy = NativePolicy.defaults
    policy.scopeConfirmed = true
    policy.excludedOrigins = ["https://excluded.example.org"]
    policy.siteOverrides = [NativeSiteOverride(origin: "https://signup.example.org")]
    if mode == "imported" {
        policy.scopeConfirmed = false
        let candidate = try store.stageImport(policy, sourceProfile: "default")
        _ = try store.adoptPending(candidateId: candidate.candidateId, hash: candidate.hash, sourceProfile: candidate.sourceProfile, expectedRevision: nil)
    } else { _ = try store.savePolicy(policy, expectedRevision: nil) }
} else if mode == "corrupt" {
    try Data("{".utf8).write(to: directory.appendingPathComponent("settings.v1.json"), options: .atomic)
}

let bridge = NativePolicyBridge(store: store)
while let line = readLine() {
    let request = try JSONSerialization.jsonObject(with: Data(line.utf8)) as! [String: Any]
    let response = bridge.response(to: request, sourceProfile: "default")
    let bytes = try JSONSerialization.data(withJSONObject: response, options: [.sortedKeys, .withoutEscapingSlashes])
    print(String(data: bytes, encoding: .utf8)!)
    fflush(stdout)
}
