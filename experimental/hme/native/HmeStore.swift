import Foundation
import CryptoKit
import CoreFoundation
#if canImport(Darwin)
import Darwin
#endif

struct HmeError: Error { let code: String; init(_ code: String) { self.code = code } }

struct HmePreferences: Equatable {
    let schemaVersion = 1
    let revision: String
    let enabled: Bool
    var dictionary: [String: Any] { ["schemaVersion": schemaVersion, "revision": revision, "enabled": enabled] }
}

struct HmeCatalogEntry: Equatable {
    let id: String
    let address: String
}

struct HmeCatalog: Equatable {
    let revision: String
    let entries: [HmeCatalogEntry]
    let selectedId: String?
    var selectedAddress: String? { entries.first { $0.id == selectedId }?.address }
    var dictionary: [String: Any] {
        ["schemaVersion": 1, "revision": revision, "entries": entries.map { ["id": $0.id, "address": $0.address] },
         "selectedId": selectedId.map { $0 as Any } ?? NSNull()]
    }
}

struct HmeOperation: Equatable {
    let id: String
    let origin: String
    let profile: String
    let label: String
    let salt: String
    var phase: String
    var digest: String?
    var dictionary: [String: Any] {
        var value: [String: Any] = ["id": id, "origin": origin, "profile": profile, "label": label, "salt": salt, "phase": phase]
        if let digest { value["digest"] = digest }
        return value
    }
    var response: [String: Any] { dictionary.filter { $0.key != "profile" } }
}

protocol HmeFileIO {
    func read(_ url: URL) throws -> Data?
    func write(_ data: Data, to url: URL) throws
}

struct HmeSystemIO: HmeFileIO {
    func read(_ url: URL) throws -> Data? {
        let descriptor = open(url.path, O_RDONLY | O_CLOEXEC | O_NOFOLLOW)
        if descriptor < 0 && errno == ENOENT { return nil }
        guard descriptor >= 0 else { throw HmeError("journal-unavailable") }
        defer { close(descriptor) }
        var metadata = stat()
        guard fstat(descriptor, &metadata) == 0, metadata.st_mode & S_IFMT == S_IFREG,
              metadata.st_size >= 0, metadata.st_size <= 131072 else { throw HmeError("journal-unavailable") }
        var result = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while true {
            let count = Darwin.read(descriptor, &buffer, buffer.count)
            if count < 0 && errno == EINTR { continue }
            guard count >= 0 else { throw HmeError("journal-unavailable") }
            if count == 0 { break }
            result.append(contentsOf: buffer.prefix(count))
            guard result.count <= 131072 else { throw HmeError("journal-unavailable") }
        }
        return result
    }

    func write(_ data: Data, to url: URL) throws {
        guard data.count <= 131072 else { throw HmeError("journal-full") }
        let temporary = url.deletingLastPathComponent().appendingPathComponent(".hme-" + UUID().uuidString)
        let descriptor = open(temporary.path, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC | O_NOFOLLOW, 0o600)
        guard descriptor >= 0 else { throw HmeError("journal-unavailable") }
        var descriptorOpen = true
        defer { if descriptorOpen { close(descriptor) }; unlink(temporary.path) }
        #if os(iOS)
        if url.lastPathComponent == "hme-catalog.v1.json" {
            do { try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: temporary.path) }
            catch { throw HmeError("catalog-unavailable") }
        }
        #endif
        var offset = 0
        while offset < data.count {
            let count = data.withUnsafeBytes { bytes in Darwin.write(descriptor, bytes.baseAddress! + offset, data.count - offset) }
            if count < 0 && errno == EINTR { continue }
            guard count > 0 else { throw HmeError("journal-unavailable") }
            offset += count
        }
        guard fsync(descriptor) == 0 else { throw HmeError("journal-unavailable") }
        let closed = close(descriptor)
        descriptorOpen = false
        guard closed == 0, rename(temporary.path, url.path) == 0 else { throw HmeError("journal-unavailable") }
        let parent = open(url.deletingLastPathComponent().path, O_RDONLY | O_CLOEXEC)
        guard parent >= 0 else { throw HmeError("journal-unavailable") }
        defer { close(parent) }
        guard fsync(parent) == 0, try read(url) == data else { throw HmeError("journal-unavailable") }
    }
}

func hmeIsUUID(_ value: String) -> Bool { value.utf8.count == 36 && UUID(uuidString: value) != nil }
func hmeIsProfile(_ value: String) -> Bool { value == "default" || hmeIsUUID(value) }
func hmeNormalizeAddress(_ value: String) -> String? {
    let text = value.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let parts = text.split(separator: "@", omittingEmptySubsequences: false)
    guard parts.count == 2, parts[1] == "icloud.com", (1...64).contains(parts[0].utf8.count),
          !parts[0].hasPrefix("."), !parts[0].hasSuffix("."), !parts[0].contains(".."),
          parts[0].utf8.allSatisfy({ (97...122).contains($0) || (48...57).contains($0) || [46, 95, 45, 43].contains($0) }) else { return nil }
    return text
}
func hmeIsHash(_ value: String) -> Bool {
    value.utf8.count == 64 && value.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
}
func hmeSHA256(_ value: String) -> String { SHA256.hash(data: Data(value.utf8)).map { String(format: "%02x", $0) }.joined() }
func hmeIsOne(_ value: Any?) -> Bool {
    guard let number = value as? NSNumber else { return false }
    return CFGetTypeID(number) != CFBooleanGetTypeID() && number.doubleValue == 1
}

final class NativeHmeStore {
    private let directory: URL?
    private let io: HmeFileIO
    private let waitForLock: () -> Void
    init(directory: URL?, io: HmeFileIO = HmeSystemIO(), waitForLock: @escaping () -> Void = { usleep(15000) }) {
        self.directory = directory; self.io = io; self.waitForLock = waitForLock
    }

    static func appGroup() -> NativeHmeStore {
        let identifier = "__APP_GROUP_IDENTIFIER__"
        let directory = identifier.hasPrefix("group.") ? FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: identifier) : nil
        return NativeHmeStore(directory: directory)
    }

    private func locked<T>(_ name: String, _ action: (URL) throws -> T) throws -> T {
        let unavailable = HmeError(name == "settings" ? "settings-unavailable" : name == "catalog" ? "catalog-unavailable" : "journal-unavailable")
        guard let directory else { throw unavailable }
        let descriptor = open(directory.appendingPathComponent("hme-" + name + ".lock").path, O_RDWR | O_CREAT | O_CLOEXEC | O_NOFOLLOW, 0o600)
        guard descriptor >= 0 else { throw unavailable }
        defer { close(descriptor) }
        var attempts = 1
        while flock(descriptor, LOCK_EX | LOCK_NB) != 0 {
            if errno == EINTR { continue }
            guard errno == EWOULDBLOCK, attempts < 4 else { throw unavailable }
            attempts += 1
            waitForLock()
        }
        defer { flock(descriptor, LOCK_UN) }
        return try action(directory)
    }

    private func object(_ data: Data) throws -> [String: Any] {
        guard data.count <= 131072, let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw HmeError("journal-unavailable") }
        return object
    }

    private func save(_ object: [String: Any], to url: URL) throws {
        let data = try JSONSerialization.data(withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes])
        guard data.count <= 131072 else { throw HmeError("journal-full") }
        try io.write(data, to: url)
    }

    private func preferences(_ directory: URL) throws -> HmePreferences {
        let url = directory.appendingPathComponent("hme-settings.v1.json")
        do {
            guard let data = try io.read(url) else {
                let value = HmePreferences(revision: UUID().uuidString.lowercased(), enabled: false)
                try save(value.dictionary, to: url)
                return value
            }
            let value = try object(data)
            guard Set(value.keys) == ["schemaVersion", "revision", "enabled"], hmeIsOne(value["schemaVersion"]),
                  let revision = value["revision"] as? String, hmeIsUUID(revision),
                  let enabled = value["enabled"] as? NSNumber, CFGetTypeID(enabled) == CFBooleanGetTypeID() else { throw HmeError("settings-unavailable") }
            return HmePreferences(revision: revision, enabled: enabled.boolValue)
        } catch { throw HmeError("settings-unavailable") }
    }

    func readPreferences() throws -> HmePreferences { try locked("settings") { try preferences($0) } }

    func setEnabled(_ enabled: Bool, expectedRevision: String) throws -> HmePreferences {
        try locked("settings") { directory in
            let previous = try preferences(directory)
            guard previous.revision == expectedRevision else { throw HmeError("settings-changed") }
            let value = HmePreferences(revision: UUID().uuidString.lowercased(), enabled: enabled)
            do { try save(value.dictionary, to: directory.appendingPathComponent("hme-settings.v1.json")) }
            catch { throw HmeError("settings-unavailable") }
            return value
        }
    }

    private func catalog(_ directory: URL) throws -> HmeCatalog {
        let url = directory.appendingPathComponent("hme-catalog.v1.json")
        do {
            guard let data = try io.read(url) else {
                let value = HmeCatalog(revision: UUID().uuidString.lowercased(), entries: [], selectedId: nil)
                try saveCatalog(value, directory)
                return value
            }
            let value = try object(data)
            guard Set(value.keys) == ["schemaVersion", "revision", "entries", "selectedId"], hmeIsOne(value["schemaVersion"]),
                  let revision = value["revision"] as? String, hmeIsUUID(revision), revision == revision.lowercased(),
                  let raw = value["entries"] as? [[String: Any]], raw.count <= 50 else { throw HmeError("catalog-unavailable") }
            var ids = Set<String>(), addresses = Set<String>()
            let entries = try raw.map { item -> HmeCatalogEntry in
                guard Set(item.keys) == ["id", "address"], let id = item["id"] as? String, hmeIsUUID(id), id == id.lowercased(),
                      let address = item["address"] as? String, hmeNormalizeAddress(address) == address,
                      ids.insert(id).inserted, addresses.insert(address).inserted else { throw HmeError("catalog-unavailable") }
                return HmeCatalogEntry(id: id, address: address)
            }
            var selectedId: String?
            if !(value["selectedId"] is NSNull) {
                guard let id = value["selectedId"] as? String, ids.contains(id) else { throw HmeError("catalog-unavailable") }
                selectedId = id
            }
            return HmeCatalog(revision: revision, entries: entries, selectedId: selectedId)
        } catch { throw HmeError("catalog-unavailable") }
    }

    private func saveCatalog(_ value: HmeCatalog, _ directory: URL) throws {
        do { try save(value.dictionary, to: directory.appendingPathComponent("hme-catalog.v1.json")) } catch { throw HmeError("catalog-unavailable") }
    }

    func readCatalog() throws -> HmeCatalog { try locked("catalog") { try catalog($0) } }

    func readSelection(catalogRevision: String? = nil, preferencesRevision: String? = nil) throws -> (HmePreferences, HmeCatalog) {
        try locked("catalog") { directory in
            let preferences = try readPreferences()
            let current = try catalog(directory)
            guard catalogRevision == nil || catalogRevision == current.revision,
                  preferencesRevision == nil || preferencesRevision == preferences.revision,
                  try readPreferences() == preferences else { throw HmeError("settings-changed") }
            return (preferences, current)
        }
    }

    private func mutateCatalog(_ change: (HmeCatalog) throws -> HmeCatalog) throws -> HmeCatalog {
        try locked("catalog") { directory in
            let next = try change(try catalog(directory))
            try saveCatalog(next, directory)
            return next
        }
    }

    func addAndSelect(_ input: String) throws -> HmeCatalog {
        guard let address = hmeNormalizeAddress(input) else { throw HmeError("invalid-address") }
        return try mutateCatalog { current in
            if let existing = current.entries.first(where: { $0.address == address }) {
                return HmeCatalog(revision: UUID().uuidString.lowercased(), entries: current.entries, selectedId: existing.id)
            }
            guard current.entries.count < 50 else { throw HmeError("catalog-full") }
            let entry = HmeCatalogEntry(id: UUID().uuidString.lowercased(), address: address)
            return HmeCatalog(revision: UUID().uuidString.lowercased(), entries: current.entries + [entry], selectedId: entry.id)
        }
    }

    func replaceSelectedAddress(_ input: String, expectedRevision: String, expectedPreferencesRevision: String? = nil) throws -> HmeCatalog {
        guard let address = hmeNormalizeAddress(input) else { throw HmeError("invalid-address") }
        guard hmeIsUUID(expectedRevision) else { throw HmeError("invalid-request") }
        return try locked("catalog") { directory in
            let current = try catalog(directory)
            guard current.revision == expectedRevision else { throw HmeError("settings-changed") }
            func replace() throws -> HmeCatalog {
                let id = current.entries.first { $0.address == address }?.id ?? UUID().uuidString.lowercased()
                if current.entries.count == 1 && current.entries[0].id == id && current.selectedId == id { return current }
                let next = HmeCatalog(revision: UUID().uuidString.lowercased(), entries: [HmeCatalogEntry(id: id, address: address)], selectedId: id)
                try saveCatalog(next, directory)
                return next
            }
            guard let expectedPreferencesRevision else { return try replace() }
            // Lock order matches readSelection (catalog, then settings). Holding both keeps OFF from landing before the save.
            return try locked("settings") { _ in
                guard try preferences(directory) == HmePreferences(revision: expectedPreferencesRevision, enabled: true) else { throw HmeError("settings-changed") }
                return try replace()
            }
        }
    }

    func select(_ id: String) throws -> HmeCatalog {
        guard hmeIsUUID(id) else { throw HmeError("invalid-request") }
        return try mutateCatalog { current in
            guard current.entries.contains(where: { $0.id == id }) else { throw HmeError("invalid-request") }
            return HmeCatalog(revision: UUID().uuidString.lowercased(), entries: current.entries, selectedId: id)
        }
    }

    func remove(_ id: String) throws -> HmeCatalog {
        guard hmeIsUUID(id) else { throw HmeError("invalid-request") }
        return try mutateCatalog { current in
            guard current.entries.contains(where: { $0.id == id }) else { throw HmeError("invalid-request") }
            return HmeCatalog(revision: UUID().uuidString.lowercased(), entries: current.entries.filter { $0.id != id },
                              selectedId: current.selectedId == id ? nil : current.selectedId)
        }
    }

    private func profile(_ text: String) throws -> String {
        guard hmeIsProfile(text) else { throw HmeError("unsupported-profile") }
        return text.lowercased()
    }

    private func journal(_ directory: URL) throws -> [HmeOperation] {
        guard let data = try io.read(directory.appendingPathComponent("hme-journal.v1.json")) else { return [] }
        let value = try object(data)
        guard Set(value.keys) == ["schemaVersion", "operations"], hmeIsOne(value["schemaVersion"]),
              let entries = value["operations"] as? [[String: Any]], entries.count <= 100 else { throw HmeError("journal-unavailable") }
        var ids = Set<String>(), scopes = Set<String>()
        return try entries.map { entry in
            let required: Set<String> = ["id", "origin", "profile", "label", "salt", "phase"]
            guard Set(entry.keys).isSuperset(of: required), Set(entry.keys).isSubset(of: required.union(["digest"])),
                  let id = entry["id"] as? String, hmeIsUUID(id), id == id.lowercased(),
                  let origin = entry["origin"] as? String, (try? NativeOrigin.normalize(origin)) == origin,
                  let storedProfile = entry["profile"] as? String, (try? profile(storedProfile)) == storedProfile,
                  let label = entry["label"] as? String, label == "iFakerX-hme-v1-" + hmeSHA256(origin) + "-" + id,
                  let salt = entry["salt"] as? String, hmeIsHash(salt),
                  let phase = entry["phase"] as? String,
                  ["prepared", "generate-dispatched", "generated", "reserve-dispatched", "confirmed", "needs-manual-review"].contains(phase),
                  ids.insert(id).inserted, scopes.insert(storedProfile + "\0" + origin).inserted else { throw HmeError("journal-unavailable") }
            let digest = entry["digest"] as? String
            guard !entry.keys.contains("digest") || (digest != nil && hmeIsHash(digest!)),
                  !["generated", "reserve-dispatched", "confirmed"].contains(phase) || digest != nil,
                  !["prepared", "generate-dispatched"].contains(phase) || digest == nil else { throw HmeError("journal-unavailable") }
            return HmeOperation(id: id, origin: origin, profile: storedProfile, label: label, salt: salt, phase: phase, digest: digest)
        }
    }

    private func saveJournal(_ entries: [HmeOperation], _ directory: URL) throws {
        try save(["schemaVersion": 1, "operations": entries.map(\.dictionary)], to: directory.appendingPathComponent("hme-journal.v1.json"))
    }

    func begin(origin: String, sourceProfile: String) throws -> HmeOperation {
        let currentProfile = try profile(sourceProfile)
        guard (try? NativeOrigin.normalize(origin)) == origin else { throw HmeError("invalid-request") }
        return try locked("journal") { directory in
            guard try readPreferences().enabled else { throw HmeError("hme-disabled") }
            var entries = try journal(directory)
            if let previous = entries.first(where: { $0.origin == origin && $0.profile == currentProfile }) { return previous }
            guard entries.count < 100 else { throw HmeError("journal-full") }
            let id = UUID().uuidString.lowercased()
            let salt = SymmetricKey(size: .bits256).withUnsafeBytes { bytes in bytes.map { String(format: "%02x", $0) }.joined() }
            let value = HmeOperation(id: id, origin: origin, profile: currentProfile, label: "iFakerX-hme-v1-" + hmeSHA256(origin) + "-" + id, salt: salt, phase: "prepared", digest: nil)
            entries.append(value)
            try saveJournal(entries, directory)
            return value
        }
    }

    private func update(_ operationId: String, _ sourceProfile: String, _ change: (inout HmeOperation) throws -> Void) throws -> HmeOperation {
        guard hmeIsUUID(operationId) else { throw HmeError("invalid-request") }
        let currentProfile = try profile(sourceProfile)
        return try locked("journal") { directory in
            var entries = try journal(directory)
            guard let index = entries.firstIndex(where: { $0.id == operationId }) else { throw HmeError("operation-not-found") }
            guard entries[index].profile == currentProfile else { throw HmeError("profile-mismatch") }
            let previous = entries[index]
            try change(&entries[index])
            if entries[index] != previous { try saveJournal(entries, directory) }
            return entries[index]
        }
    }

    func readOperation(operationId: String, sourceProfile: String) throws -> HmeOperation { try update(operationId, sourceProfile) { _ in } }

    func claim(operationId: String, stage: String, sourceProfile: String) throws -> HmeOperation {
        try update(operationId, sourceProfile) { value in
            guard try readPreferences().enabled else { throw HmeError("hme-disabled") }
            guard (stage == "generate" && value.phase == "prepared") || (stage == "reserve" && value.phase == "generated" && value.digest != nil) else { throw HmeError("invalid-transition") }
            value.phase = stage == "generate" ? "generate-dispatched" : "reserve-dispatched"
        }
    }

    func recordCandidate(operationId: String, digest: String, sourceProfile: String) throws -> HmeOperation {
        guard hmeIsHash(digest) else { throw HmeError("invalid-request") }
        return try update(operationId, sourceProfile) { value in
            guard value.phase == "generate-dispatched" && value.digest == nil else { throw HmeError("invalid-transition") }
            value.digest = digest; value.phase = "generated"
        }
    }

    func markUncertain(operationId: String, stage: String, sourceProfile: String) throws -> HmeOperation {
        try update(operationId, sourceProfile) { value in
            guard (stage == "generate" && ["generate-dispatched", "generated"].contains(value.phase)) ||
                  (stage == "reserve" && value.phase == "reserve-dispatched") else { throw HmeError("invalid-transition") }
            value.phase = "needs-manual-review"
        }
    }

    func markConfirmed(operationId: String, digest: String, sourceProfile: String) throws -> HmeOperation {
        guard hmeIsHash(digest) else { throw HmeError("invalid-request") }
        return try update(operationId, sourceProfile) { value in
            guard ["reserve-dispatched", "needs-manual-review", "confirmed"].contains(value.phase), value.digest == digest else { throw HmeError("invalid-transition") }
            value.phase = "confirmed"
        }
    }
}
