import CryptoKit
import Foundation

struct NativeMigrationReceipt: Codable, Equatable {
    var kind: String
    var candidateId: String?
    var sourceProfile: String?
    var hash: String?

    static let fresh = NativeMigrationReceipt(kind: "fresh")

    init(kind: String, candidateId: String? = nil, sourceProfile: String? = nil, hash: String? = nil) {
        self.kind = kind
        self.candidateId = candidateId
        self.sourceProfile = sourceProfile
        self.hash = hash
    }

    init(from decoder: Decoder) throws {
        let container = try nativeStrictContainer(decoder, required: ["kind"], optional: ["candidateId", "sourceProfile", "hash"])
        let corrupted = DecodingError.dataCorrupted(DecodingError.Context(codingPath: decoder.codingPath, debugDescription: "receipt"))
        kind = try container.decode(String.self, forKey: NativePolicyKey("kind"))
        let present = Set(container.allKeys.map(\.stringValue))
        switch kind {
            case "fresh":
                guard present == ["kind"] else { throw corrupted }
            case "imported":
                guard present.count == 4 else { throw corrupted }
                let id = try container.decode(String.self, forKey: NativePolicyKey("candidateId"))
                let profile = try container.decode(String.self, forKey: NativePolicyKey("sourceProfile"))
                let digest = try container.decode(String.self, forKey: NativePolicyKey("hash"))
                guard nativeIsUUID(id), nativeIsProfile(profile), nativeIsHash(digest) else { throw corrupted }
                candidateId = id
                sourceProfile = profile
                hash = digest
            default:
                throw corrupted
        }
    }
}

/// `settings.initialized.v1`. The file existing means that settings were created once and are never invented again.
struct NativeInitialization: Codable {
    var initialized = 1
    /// The revision of defaults that were created without the user. Every edit changes the active revision, so this stops
    /// matching with the edit itself. Markers from older versions lack it, and their settings count as chosen.
    var automaticRevision: String?
}

extension NativeInitialization {
    init(from decoder: Decoder) throws {
        let container = try nativeStrictContainer(decoder, required: ["initialized"], optional: ["automaticRevision"])
        let corrupted = DecodingError.dataCorrupted(DecodingError.Context(codingPath: decoder.codingPath, debugDescription: "marker"))
        initialized = try nativeWholeNumber(container, "initialized")
        automaticRevision = container.contains(NativePolicyKey("automaticRevision"))
            ? try container.decode(String.self, forKey: NativePolicyKey("automaticRevision")) : nil
        guard initialized == 1, automaticRevision.map(nativeIsUUID) ?? true else { throw corrupted }
    }
}

struct NativePolicySnapshot: Codable, Equatable {
    var schemaVersion: Int
    var revision: String
    var policy: NativePolicy
    var migrationReceipt: NativeMigrationReceipt?

    init(schemaVersion: Int = 1, revision: String, policy: NativePolicy, migrationReceipt: NativeMigrationReceipt? = nil) {
        self.schemaVersion = schemaVersion
        self.revision = revision
        self.policy = policy
        self.migrationReceipt = migrationReceipt
    }

    init(from decoder: Decoder) throws {
        let container = try nativeStrictContainer(decoder, required: ["schemaVersion", "revision", "policy"], optional: ["migrationReceipt"])
        let corrupted = DecodingError.dataCorrupted(DecodingError.Context(codingPath: decoder.codingPath, debugDescription: "snapshot"))
        schemaVersion = try nativeWholeNumber(container, "schemaVersion")
        revision = try container.decode(String.self, forKey: NativePolicyKey("revision"))
        policy = try container.decode(NativePolicy.self, forKey: NativePolicyKey("policy"))
        migrationReceipt = container.contains(NativePolicyKey("migrationReceipt"))
            ? try container.decode(NativeMigrationReceipt.self, forKey: NativePolicyKey("migrationReceipt")) : nil
        guard schemaVersion == 1, nativeIsUUID(revision), (try? policy.validated()) == policy else { throw corrupted }
    }
}

/// What the app shows for the stored settings and the legacy candidate beside them, read as one consistent pair.
struct NativeAppState: Equatable {
    /// `nil` while `pending` is offered for import. Nothing can be edited until that is decided.
    var snapshot: NativePolicySnapshot?
    var pending: NativeMigrationCandidate?
    /// The revision of the settings that adopting `pending` replaces.
    var legacyRevision: String?
    /// Why a leftover beside `snapshot` could not be read.
    var pendingErrorCode: String?
    /// `pending` can no longer be imported into `snapshot`, only removed.
    var cleanupNeeded: Bool { snapshot != nil && pending != nil }
}

struct NativeMigrationCandidate: Codable, Equatable {
    var schemaVersion: Int
    var candidateId: String
    var sourceProfile: String
    var hash: String
    var policy: NativePolicy

    init(schemaVersion: Int = 1, candidateId: String, sourceProfile: String, hash: String, policy: NativePolicy) {
        self.schemaVersion = schemaVersion
        self.candidateId = candidateId
        self.sourceProfile = sourceProfile
        self.hash = hash
        self.policy = policy
    }

    init(from decoder: Decoder) throws {
        let container = try nativeStrictContainer(decoder, required: ["schemaVersion", "candidateId", "sourceProfile", "hash", "policy"])
        let corrupted = DecodingError.dataCorrupted(DecodingError.Context(codingPath: decoder.codingPath, debugDescription: "candidate"))
        schemaVersion = try nativeWholeNumber(container, "schemaVersion")
        candidateId = try container.decode(String.self, forKey: NativePolicyKey("candidateId"))
        sourceProfile = try container.decode(String.self, forKey: NativePolicyKey("sourceProfile"))
        hash = try container.decode(String.self, forKey: NativePolicyKey("hash"))
        policy = try container.decode(NativePolicy.self, forKey: NativePolicyKey("policy"))
        guard schemaVersion == 1, nativeIsUUID(candidateId), nativeIsProfile(sourceProfile), nativeIsHash(hash),
              (try? policy.validated()) == policy,
              (try? NativeMigrationCandidate.digest(sourceProfile: sourceProfile, policy: policy)) == hash else { throw corrupted }
    }

    private struct HashInput: Encodable {
        let schemaVersion: Int
        let sourceProfile: String
        let policy: NativePolicy
    }

    static func digest(sourceProfile: String, policy: NativePolicy) throws -> String {
        let data = try nativeEncode(HashInput(schemaVersion: 1, sourceProfile: sourceProfile, policy: policy))
        return SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }
}
