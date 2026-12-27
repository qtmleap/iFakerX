import CoreFoundation
import Darwin
import Foundation

struct AliasSelection: Equatable {
    let preferencesRevision: String
    let catalogRevision: String
    let identifier: String
    let address: String
}

struct ReadOnlyAliasStore {
    let directory: URL?

    func readSelection() -> AliasSelection? {
        guard let directory else { return nil }
        return try? withLock(directory.appendingPathComponent("hme-catalog.lock")) {
            try withLock(directory.appendingPathComponent("hme-settings.lock")) {
                try selection(in: directory)
            }
        }
    }

    func confirmedAddress(for displayed: AliasSelection) -> String? {
        readSelection() == displayed ? displayed.address : nil
    }

    private enum ReadFailure: Error { case unavailable }

    private func withLock<Value>(_ url: URL, action: () throws -> Value) throws -> Value {
        let descriptor = open(url.path, O_RDONLY | O_CLOEXEC | O_NOFOLLOW)
        guard descriptor >= 0 else { throw ReadFailure.unavailable }
        defer { close(descriptor) }
        var metadata = stat()
        guard fstat(descriptor, &metadata) == 0, metadata.st_mode & S_IFMT == S_IFREG,
              flock(descriptor, LOCK_SH | LOCK_NB) == 0 else { throw ReadFailure.unavailable }
        defer { flock(descriptor, LOCK_UN) }
        return try action()
    }

    private func readObject(_ url: URL) throws -> [String: Any] {
        let descriptor = open(url.path, O_RDONLY | O_CLOEXEC | O_NOFOLLOW)
        guard descriptor >= 0 else { throw ReadFailure.unavailable }
        defer { close(descriptor) }
        var metadata = stat()
        guard fstat(descriptor, &metadata) == 0, metadata.st_mode & S_IFMT == S_IFREG,
              metadata.st_size >= 0, metadata.st_size <= 131072 else { throw ReadFailure.unavailable }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while true {
            let count = Darwin.read(descriptor, &buffer, buffer.count)
            if count < 0 && errno == EINTR { continue }
            guard count >= 0 else { throw ReadFailure.unavailable }
            if count == 0 { break }
            data.append(contentsOf: buffer.prefix(count))
            guard data.count <= 131072 else { throw ReadFailure.unavailable }
        }
        guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw ReadFailure.unavailable
        }
        return object
    }

    private func isVersionOne(_ value: Any?) -> Bool {
        guard let number = value as? NSNumber else { return false }
        return CFGetTypeID(number) != CFBooleanGetTypeID() && number.doubleValue == 1
    }

    private func isUUID(_ value: String) -> Bool {
        value.utf8.count == 36 && UUID(uuidString: value) != nil
    }

    private func validAddress(_ value: String) -> Bool {
        let parts = value.split(separator: "@", omittingEmptySubsequences: false)
        guard parts.count == 2, parts[1] == "icloud.com", (1 ... 64).contains(parts[0].utf8.count),
              !parts[0].hasPrefix("."), !parts[0].hasSuffix("."), !parts[0].contains("..") else { return false }
        return parts[0].utf8.allSatisfy {
            (97 ... 122).contains($0) || (48 ... 57).contains($0) || [46, 95, 45, 43].contains($0)
        }
    }

    private func selection(in directory: URL) throws -> AliasSelection {
        let preferences = try readObject(directory.appendingPathComponent("hme-settings.v1.json"))
        guard Set(preferences.keys) == ["schemaVersion", "revision", "enabled"],
              isVersionOne(preferences["schemaVersion"]),
              let preferencesRevision = preferences["revision"] as? String, isUUID(preferencesRevision),
              let enabled = preferences["enabled"] as? NSNumber,
              CFGetTypeID(enabled) == CFBooleanGetTypeID(), enabled.boolValue else { throw ReadFailure.unavailable }
        let catalog = try readObject(directory.appendingPathComponent("hme-catalog.v1.json"))
        guard Set(catalog.keys) == ["schemaVersion", "revision", "entries", "selectedId"],
              isVersionOne(catalog["schemaVersion"]),
              let catalogRevision = catalog["revision"] as? String, isUUID(catalogRevision),
              catalogRevision == catalogRevision.lowercased(),
              let entries = catalog["entries"] as? [[String: Any]], entries.count <= 50,
              let selectedID = catalog["selectedId"] as? String else { throw ReadFailure.unavailable }
        var identifiers = Set<String>()
        var addresses = Set<String>()
        var selectedAddress: String?
        for entry in entries {
            guard Set(entry.keys) == ["id", "address"],
                  let identifier = entry["id"] as? String, isUUID(identifier), identifier == identifier.lowercased(),
                  let address = entry["address"] as? String, validAddress(address),
                  identifiers.insert(identifier).inserted, addresses.insert(address).inserted
            else {
                throw ReadFailure.unavailable
            }
            if identifier == selectedID { selectedAddress = address }
        }
        guard let selectedAddress else { throw ReadFailure.unavailable }
        return AliasSelection(preferencesRevision: preferencesRevision, catalogRevision: catalogRevision,
                              identifier: selectedID, address: selectedAddress)
    }
}
