import CryptoKit
import Foundation

// Test harness, fixtures and shared builders for the native policy checks.

var failures = 0
var checks = 0
func check(_ condition: @autoclosure () -> Bool, _ message: String, line: Int = #line) {
    checks += 1
    if !condition() {
        failures += 1
        FileHandle.standardError.write(Data("FAIL line \(line): \(message)\n".utf8))
    }
}

func outcome(_ body: () throws -> some Any) -> String {
    do { _ = try body(); return "ok" } catch let error as NativePolicyError { return error.code } catch { return "other:\(type(of: error))" }
}

func value<T>(_ body: () throws -> T) -> T? { try? body() }

var tempDirectories: [URL] = []
func makeDirectory() -> URL {
    let url = URL(fileURLWithPath: NSTemporaryDirectory(), isDirectory: true)
        .appendingPathComponent("ifakerx-native-policy-" + UUID().uuidString, isDirectory: true)
    try! FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    tempDirectories.append(url)
    return url
}

func active(_ dir: URL) -> URL { dir.appendingPathComponent("settings.v1.json") }
func pending(_ dir: URL) -> URL { dir.appendingPathComponent("pending-migration.json") }
func lockFile(_ dir: URL) -> URL { dir.appendingPathComponent("settings.lock") }
func listing(_ dir: URL) -> [String] {
    ((try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []).sorted()
}

func bytes(_ url: URL) -> Data? { try? Data(contentsOf: url) }
func mtime(_ url: URL) -> Date? { (try? FileManager.default.attributesOfItem(atPath: url.path))?[.modificationDate] as? Date }

let fixturePath = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "tests/fixtures/native-policy-vectors.json"
let fixture = try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: fixturePath))) as! [String: Any]

func policyJSON(scope: Bool = true, excluded: [String] = [], overrides: [String] = []) -> String {
    let list = excluded.map { "\"\($0)\"" }.joined(separator: ",")
    return "{\"version\":3,\"scopeConfirmed\":\(scope),\"excludedOrigins\":[\(list)],\"siteOverrides\":[\(overrides.joined(separator: ","))]}"
}

func ovJSON(_ origin: String, trigger: String = "focus", mode: String = "confirm", approved: Bool = false,
            pw: Bool = false, tel: Bool = false, style: String = "any") -> String
{
    "{\"origin\":\"\(origin)\",\"trigger\":\"\(trigger)\",\"mode\":\"\(mode)\",\"autoApproved\":\(approved),\"fillPassword\":\(pw),\"fillTel\":\(tel),\"nameStyle\":\"\(style)\"}"
}

func decodePolicy(_ json: String) -> NativePolicy { try! JSONDecoder().decode(NativePolicy.self, from: Data(json.utf8)) }
func pol(scope: Bool = true, excluded: [String] = [], overrides: [String] = []) -> NativePolicy {
    decodePolicy(policyJSON(scope: scope, excluded: excluded, overrides: overrides))
}

func jsonObject(_ encodable: Encodable) -> [String: Any] {
    let data = try! JSONEncoder().encode(AnyEncodable(encodable))
    return try! JSONSerialization.jsonObject(with: data) as! [String: Any]
}

struct AnyEncodable: Encodable {
    let wrapped: Encodable
    init(_ wrapped: Encodable) { self.wrapped = wrapped }
    func encode(to encoder: Encoder) throws { try wrapped.encode(to: encoder) }
}

func sortedData(_ object: Any) -> Data {
    try! JSONSerialization.data(withJSONObject: object, options: [.sortedKeys, .fragmentsAllowed])
}

func fileObject(_ url: URL) -> [String: Any]? {
    guard let data = bytes(url) else { return nil }
    return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
}

func writeObject(_ object: [String: Any], to url: URL) {
    try! JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]).write(to: url)
}

@discardableResult
func writeOldFalse(_ dir: URL, excluded: [String] = [], overrides: [String] = []) -> NativePolicySnapshot {
    let snapshot = NativePolicySnapshot(revision: UUID().uuidString, policy: pol(scope: false, excluded: excluded, overrides: overrides))
    try! JSONEncoder().encode(snapshot).write(to: active(dir))
    return snapshot
}

func sentinel(_ dir: URL) -> URL { dir.appendingPathComponent("settings.initialized.v1") }
func isUUID(_ text: String) -> Bool { UUID(uuidString: text) != nil }
func set(_ object: [String: Any], _ path: [String], _ newValue: Any?) -> [String: Any] {
    var copy = object
    if path.count == 1 {
        if let newValue { copy[path[0]] = newValue } else { copy.removeValue(forKey: path[0]) }
    } else {
        copy[path[0]] = set(copy[path[0]] as? [String: Any] ?? [:], Array(path.dropFirst()), newValue)
    }
    return copy
}

func originsOf(_ policy: NativePolicy) -> [String] { jsonObject(policy)["excludedOrigins"] as? [String] ?? [] }
func overridesOf(_ policy: NativePolicy) -> [[String: Any]] { jsonObject(policy)["siteOverrides"] as? [[String: Any]] ?? [] }

let profileA = "0F1E2D3C-4B5A-4978-8796-A5B4C3D2E1F0"
let profileB = "AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE"
let legacyPolicy = pol(scope: true, excluded: ["https://legacy.example.org"],
                       overrides: [ovJSON("https://shop.example.org", trigger: "load", mode: "auto", approved: true, pw: true, tel: true, style: "female")])

func behaviorJSON(trigger: String = "load", mode: String = "confirm", approved: Bool = false,
                  pw: Bool = false, tel: Bool = false, style: String = "any") -> String
{
    "{\"trigger\":\"\(trigger)\",\"mode\":\"\(mode)\",\"autoApproved\":\(approved),\"fillPassword\":\(pw),\"fillTel\":\(tel),\"nameStyle\":\"\(style)\"}"
}

func polWithDefaults(_ behavior: String?, scope: Bool = true, excluded: [String] = [], overrides: [String] = []) -> String {
    let list = excluded.map { "\"\($0)\"" }.joined(separator: ",")
    let tail = behavior.map { ",\"defaultBehavior\":\($0)" } ?? ""
    return "{\"version\":3,\"scopeConfirmed\":\(scope),\"excludedOrigins\":[\(list)],\"siteOverrides\":[\(overrides.joined(separator: ","))]\(tail)}"
}

final class FaultIO: NativePolicyFileIO {
    let base = NativePolicySystemIO()
    var log: [String] = []
    var failRead: ((URL) -> Bool)?
    var failWrite: ((URL) -> Bool)?
    var failRemove: ((URL) -> Bool)?
    var garbageAfterWrite: ((URL) -> Bool)?
    var garbageNext: URL?
    var lockProbe: URL?
    var lockViolations = 0
    struct Fault: Error {}
    func probe(_ label: String, _ url: URL) {
        log.append("\(label):\(url.lastPathComponent)")
        guard let lock = lockProbe else { return }
        let fd = open(lock.path, O_RDWR)
        if fd >= 0 {
            if flock(fd, LOCK_EX | LOCK_NB) == 0 { lockViolations += 1; flock(fd, LOCK_UN) }
            close(fd)
        }
    }

    func read(_ url: URL) throws -> Data? {
        probe("read", url)
        if failRead?(url) == true { throw Fault() }
        if garbageNext == url { garbageNext = nil; return Data("{}".utf8) }
        return try base.read(url)
    }

    func writeAtomically(_ data: Data, to url: URL) throws {
        probe("write", url)
        if failWrite?(url) == true { throw Fault() }
        try base.writeAtomically(data, to: url)
        if garbageAfterWrite?(url) == true { garbageNext = url }
    }

    func remove(_ url: URL) throws {
        probe("remove", url)
        if failRemove?(url) == true { throw Fault() }
        try base.remove(url)
    }
}
