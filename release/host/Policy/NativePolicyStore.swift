import Foundation
#if canImport(Darwin)
import Darwin
#elseif canImport(Glibc)
import Glibc
#endif

final class NativePolicyStore {
    private let directory: URL?
    private let io: NativePolicyFileIO

    init(directory: URL?, io: NativePolicyFileIO = NativePolicySystemIO()) {
        self.directory = directory
        self.io = io
    }

    static func appGroup() -> NativePolicyStore {
        guard let identifier = Bundle.main.object(forInfoDictionaryKey: "IFakerXAppGroupIdentifier") as? String,
              identifier.hasPrefix("group."),
              let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: identifier)
        else {
            return NativePolicyStore(directory: nil)
        }
        return NativePolicyStore(directory: container)
    }

    private enum ActiveState {
        case absent
        case valid(NativePolicySnapshot)
        case invalid
    }

    private func url(_ name: String) throws -> URL {
        guard let directory else { throw NativePolicyError("native-unavailable") }
        return directory.appendingPathComponent(name)
    }

    private func locked<T>(exclusive: Bool, _ body: () throws -> T) throws -> T {
        let lockPath = try url("settings.lock").path
        let descriptor = open(lockPath, O_RDWR | O_CREAT | O_CLOEXEC | O_NOFOLLOW, 0o600)
        guard descriptor >= 0 else { throw NativePolicyError("native-unavailable") }
        defer { close(descriptor) }
        let mode = (exclusive ? LOCK_EX : LOCK_SH) | LOCK_NB
        var attempts = 0
        while flock(descriptor, mode) != 0 {
            if errno == EINTR { continue }
            guard errno == EWOULDBLOCK else { throw NativePolicyError("native-unavailable") }
            attempts += 1
            if attempts >= 4 { throw NativePolicyError("native-busy") }
            usleep(15000)
        }
        defer { flock(descriptor, LOCK_UN) }
        return try body()
    }

    private func readDocument(_ name: String) throws -> Data? {
        let target = try url(name)
        do { return try io.read(target) } catch { throw NativePolicyError("native-unavailable") }
    }

    private func decodeDocument<T: Decodable>(_ type: T.Type, _ data: Data) throws -> T {
        guard data.count <= nativeMaxDocumentBytes, let value = try? JSONDecoder().decode(type, from: data) else {
            throw NativePolicyError("native-invalid-settings")
        }
        return value
    }

    private func writeDocument(_ value: some Encodable, name: String) throws {
        let target = try url(name)
        let data = try nativeEncode(value)
        guard data.count <= nativeMaxDocumentBytes else { throw NativePolicyError("native-invalid-settings") }
        do { try io.writeAtomically(data, to: target) } catch { throw NativePolicyError("native-unavailable") }
        guard let readback = try readDocument(name), readback == data else { throw NativePolicyError("native-unavailable") }
    }

    private func loadActive() throws -> ActiveState {
        guard let data = try readDocument("settings.v1.json") else { return .absent }
        guard let snapshot = try? decodeDocument(NativePolicySnapshot.self, data) else { return .invalid }
        return .valid(snapshot)
    }

    private func loadPending() throws -> NativeMigrationCandidate? {
        guard let data = try readDocument("pending-migration.json") else { return nil }
        return try decodeDocument(NativeMigrationCandidate.self, data)
    }

    private func checkRevision(_ state: ActiveState, expected: String?) throws -> NativePolicySnapshot? {
        switch state {
            case .absent:
                guard expected == nil else { throw NativePolicyError("stale-settings") }
                return nil
            case let .valid(snapshot):
                guard let expected, expected == snapshot.revision else { throw NativePolicyError("stale-settings") }
                return snapshot
            case .invalid:
                throw NativePolicyError("stale-settings")
        }
    }

    private func removePending() throws {
        let target = try url("pending-migration.json")
        do { try io.remove(target) } catch { throw NativePolicyError("native-unavailable") }
    }

    func readSnapshot() throws -> NativePolicySnapshot {
        try locked(exclusive: false) {
            switch try loadActive() {
                case .absent: throw NativePolicyError("native-settings-absent")
                case .invalid: throw NativePolicyError("native-invalid-settings")
                case let .valid(snapshot): snapshot
            }
        }
    }

    func readRuntimeSnapshot() throws -> NativePolicySnapshot {
        try readRuntimeSettings().snapshot
    }

    /// `canStageLegacy` marks untouched defaults, the only settings in use that the extension may offer its old policy over.
    /// It is read under the same lock as the snapshot. A marker that cannot be read withholds the offer and nothing else.
    func readRuntimeSettings() throws -> (snapshot: NativePolicySnapshot, canStageLegacy: Bool) {
        try locked(exclusive: false) {
            let state = try loadActive()
            switch state {
                case .absent: throw NativePolicyError("native-settings-absent")
                case .invalid: throw NativePolicyError("native-invalid-settings")
                case let .valid(snapshot):
                    if try awaitsMigration(snapshot) { throw NativePolicyError("migration-pending") }
                    return (snapshot, (try? isUntouched(snapshot)) ?? false)
            }
        }
    }

    func savePolicy(_ policy: NativePolicy, expectedRevision: String?) throws -> NativePolicySnapshot {
        try savePolicy(policy, expectedRevision: expectedRevision, revision: UUID().uuidString)
    }

    /// What a save stores for `policy`. It touches no file, so a caller can validate before queueing the save.
    static func storedPolicy(_ policy: NativePolicy) throws -> NativePolicy {
        var validated = try policy.validated().unconfirmedSanitized()
        validated.scopeConfirmed = true
        return validated
    }

    /// The caller names the new revision, so a following edit can already be pinned to it while this save is queued.
    func savePolicy(_ policy: NativePolicy, expectedRevision: String?, revision: String) throws -> NativePolicySnapshot {
        let validated = try Self.storedPolicy(policy)
        return try locked(exclusive: true) {
            let current = try checkRevision(loadActive(), expected: expectedRevision)
            if let current {
                guard current.policy.scopeConfirmed else { throw NativePolicyError("stale-settings") }
                // A candidate staged while the defaults were on screen has to be offered before an edit can close it.
                if try awaitsMigration(current) { throw NativePolicyError("stale-settings") }
            }
            let snapshot = NativePolicySnapshot(revision: revision, policy: validated,
                                                migrationReceipt: current?.migrationReceipt ?? NativeMigrationReceipt.fresh)
            try markInitialized()
            try writeDocument(snapshot, name: "settings.v1.json")
            return snapshot
        }
    }

    private static let initializedName = "settings.initialized.v1"

    private func isInitialized() throws -> Bool {
        try readDocument(Self.initializedName) != nil
    }

    private func markInitialized(automaticRevision: String? = nil) throws {
        guard try !isInitialized() else { return }
        try writeDocument(NativeInitialization(automaticRevision: automaticRevision), name: Self.initializedName)
    }

    /// Defaults that `prepareForApp` created and nobody has edited, reset or decided a migration for since.
    /// A marker that cannot be understood proves nothing, so its settings count as chosen.
    private func isUntouched(_ snapshot: NativePolicySnapshot) throws -> Bool {
        guard snapshot.policy == .defaults, snapshot.migrationReceipt == .fresh, let data = try readDocument(Self.initializedName),
              let marker = try? decodeDocument(NativeInitialization.self, data) else { return false }
        return marker.automaticRevision == snapshot.revision
    }

    /// Whether a legacy candidate may still replace `snapshot`.
    private func acceptsMigration(_ snapshot: NativePolicySnapshot) throws -> Bool {
        if !snapshot.policy.scopeConfirmed && snapshot.migrationReceipt == nil { return true }
        return try isUntouched(snapshot)
    }

    /// Whether `snapshot` is paused until its legacy candidate is decided. Settings that no candidate may replace never read
    /// it, so a damaged leftover cannot stop them. An unreadable marker only counts beside a candidate.
    private func awaitsMigration(_ snapshot: NativePolicySnapshot) throws -> Bool {
        let eligible = Result { try acceptsMigration(snapshot) }
        if case .success(false) = eligible { return false }
        guard try unadoptedPending(.valid(snapshot)) != nil else { return false }
        return try eligible.get()
    }

    func prepareForApp() throws -> NativePolicySnapshot {
        try locked(exclusive: true) { try prepareLocked() }
    }

    /// Prepares the settings and classifies the candidate beside them under one lock. With two, a candidate staged in
    /// between would look like a leftover of the settings it may still replace.
    func prepareAppState() throws -> NativeAppState {
        try locked(exclusive: true) {
            let snapshot: NativePolicySnapshot
            do { snapshot = try prepareLocked() } catch let error as NativePolicyError where error.code == "migration-pending" {
                let state = try loadActive()
                var revision: String?
                if case let .valid(replaceable) = state { revision = replaceable.revision }
                return try NativeAppState(pending: unadoptedPending(state), legacyRevision: revision)
            }
            do { return try NativeAppState(snapshot: snapshot, pending: unadoptedPending(.valid(snapshot))) } catch let error as NativePolicyError {
                // Nothing can be done about a damaged leftover, so it is not reported.
                return NativeAppState(snapshot: snapshot, pendingErrorCode: error.code == "native-invalid-settings" ? nil : error.code)
            }
        }
    }

    private func prepareLocked() throws -> NativePolicySnapshot {
        let state = try loadActive()
        switch state {
            case .invalid:
                throw NativePolicyError("native-invalid-settings")
            case let .valid(snapshot):
                if snapshot.policy.scopeConfirmed { try markInitialized() }
                if try awaitsMigration(snapshot) { throw NativePolicyError("migration-pending") }
                if snapshot.policy.scopeConfirmed { return snapshot }
                let upgraded = try NativePolicySnapshot(revision: UUID().uuidString, policy: snapshot.policy.importSanitized(),
                                                        migrationReceipt: snapshot.migrationReceipt ?? NativeMigrationReceipt.fresh)
                try markInitialized()
                try writeDocument(upgraded, name: "settings.v1.json")
                return upgraded
            case .absent:
                if try unadoptedPending(state) != nil { throw NativePolicyError("migration-pending") }
                if try isInitialized() { throw NativePolicyError("native-settings-absent") }
                let fresh = NativePolicySnapshot(revision: UUID().uuidString, policy: .defaults, migrationReceipt: .fresh)
                try markInitialized(automaticRevision: fresh.revision)
                try writeDocument(fresh, name: "settings.v1.json")
                return fresh
        }
    }

    private func unadoptedPending(_ state: ActiveState) throws -> NativeMigrationCandidate? {
        guard let candidate = try loadPending() else { return nil }
        if case let .valid(snapshot) = state,
           let receipt = snapshot.migrationReceipt, receipt.kind == "imported", receipt.candidateId == candidate.candidateId
        {
            return nil
        }
        return candidate
    }

    func readPending() throws -> NativeMigrationCandidate? {
        try locked(exclusive: false) { try unadoptedPending(loadActive()) }
    }

    func stageImport(_ policy: NativePolicy, sourceProfile: String) throws -> NativeMigrationCandidate {
        guard nativeIsProfile(sourceProfile) else { throw NativePolicyError("native-invalid-request") }
        let validated = try policy.validated()
        return try locked(exclusive: true) {
            switch try loadActive() {
                case .invalid: throw NativePolicyError("native-invalid-settings")
                case let .valid(snapshot):
                    guard try acceptsMigration(snapshot) else { throw NativePolicyError("native-already-active") }
                    // Defaults over defaults would pause filling with nothing to import.
                    if snapshot.policy == .defaults, try validated.importSanitized() == .defaults { throw NativePolicyError("native-already-active") }
                case .absent: break
            }
            if let existing = try loadPending() {
                guard existing.sourceProfile == sourceProfile, existing.policy == validated else { throw NativePolicyError("migration-pending") }
                return existing
            }
            let candidate = try NativeMigrationCandidate(candidateId: UUID().uuidString, sourceProfile: sourceProfile,
                                                         hash: NativeMigrationCandidate.digest(sourceProfile: sourceProfile, policy: validated),
                                                         policy: validated)
            try writeDocument(candidate, name: "pending-migration.json")
            return candidate
        }
    }

    func adoptPending(candidateId: String, hash: String, sourceProfile: String, expectedRevision: String?) throws -> NativePolicySnapshot {
        try locked(exclusive: true) {
            guard let candidate = try loadPending() else { throw NativePolicyError("migration-missing") }
            guard candidate.candidateId == candidateId, candidate.hash == hash, candidate.sourceProfile == sourceProfile else {
                throw NativePolicyError("migration-stale")
            }
            let current = try checkRevision(loadActive(), expected: expectedRevision)
            if let current, try !acceptsMigration(current) {
                throw NativePolicyError("native-already-active")
            }
            let receipt = NativeMigrationReceipt(kind: "imported", candidateId: candidate.candidateId,
                                                 sourceProfile: candidate.sourceProfile, hash: candidate.hash)
            let snapshot = try NativePolicySnapshot(revision: UUID().uuidString, policy: candidate.policy.importSanitized(), migrationReceipt: receipt)
            try markInitialized()
            try writeDocument(snapshot, name: "settings.v1.json")
            _ = try? removePending()
            return snapshot
        }
    }

    func discardPending(candidateId: String) throws {
        try locked(exclusive: true) {
            guard let candidate = try loadPending() else { throw NativePolicyError("migration-missing") }
            guard candidate.candidateId == candidateId else { throw NativePolicyError("migration-stale") }
            // Declining the import is a decision for the current settings, recorded before the candidate is gone.
            if case let .valid(snapshot) = try loadActive(), try isUntouched(snapshot) {
                try writeDocument(NativeInitialization(), name: Self.initializedName)
            }
            try removePending()
        }
    }

    func resetPolicy() throws -> NativePolicySnapshot {
        try locked(exclusive: true) {
            let snapshot = NativePolicySnapshot(revision: UUID().uuidString, policy: .defaults, migrationReceipt: .fresh)
            try markInitialized()
            try writeDocument(snapshot, name: "settings.v1.json")
            _ = try? removePending()
            return snapshot
        }
    }
}
