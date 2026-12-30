import Foundation
#if canImport(Combine)
import Combine

@MainActor
final class NativeSettingsModel: ObservableObject {
    static let selectableTriggers = ["load", "focus"]
    static let approvalNeededCode = "auto-approval-needed"
    /// Everything read from or written to the store, published as one value so a view never sees half of an update.
    private struct State: Equatable {
        var snapshot: NativePolicySnapshot?
        var pending: NativeMigrationCandidate?
        var errorCode: String?
        var isMissing = false
        var cleanupNeeded = false
        var legacyRevision: String?
        var isLoaded = false
    }

    /// Applies the outcome of a store job and returns whether the job succeeded.
    private typealias Change = (inout State) -> Bool

    /// What views read. It may already contain edits whose save is still queued.
    @Published private var shown = State()
    /// What the finished jobs established. It replaces `shown` once no newer job is outstanding.
    private var settled = State()
    private var lastTicket = 0
    private var lastJobSucceeded = true
    /// The failure of an edit that no reload issued after it was shown has answered yet.
    private var unansweredFailure: String?
    /// A rejected entry in an editor. The loaded settings stay valid and editable.
    @Published private(set) var inputErrorCode: String?
    @Published private(set) var reloadNeeded = false
    private let store: NativePolicyStore
    private let worker: NativeStoreWorker

    /// File work runs on `worker`, so no call below blocks the main thread. A `Bool` result reports whether the edit was
    /// accepted; a save that the store refuses later is taken back and reported in `errorCode`.
    init(store: NativePolicyStore, worker: NativeStoreWorker = NativeStoreWorker(label: "settings")) {
        self.store = store
        self.worker = worker
    }

    var snapshot: NativePolicySnapshot? { shown.snapshot }
    var pending: NativeMigrationCandidate? { shown.pending }
    /// A store or read failure. It stops editing until the settings are reloaded.
    var errorCode: String? { shown.errorCode }
    var isMissing: Bool { shown.isMissing }
    var cleanupNeeded: Bool { shown.cleanupNeeded }
    var legacyRevision: String? { shown.legacyRevision }
    var canEdit: Bool { snapshot != nil && errorCode == nil }
    /// Settings that are still being read for the first time are not reported as a problem.
    var settingsState: HostSettingsState { HostSettingsState(isLoaded: snapshot != nil || !shown.isLoaded, errorCode: errorCode) }
    /// A store failure has its own inline notice and outranks this reminder.
    var showsReloadNotice: Bool { reloadNeeded && errorCode == nil }

    func dismissReloadNotice() { reloadNeeded = false }

    #if DEBUG
    /// The first read of the process fails, so UI tests can see a store error and recover from it.
    nonisolated static let failsFirstLoad = ProcessInfo.processInfo.arguments.contains("-IFakerXDebugInitialStoreError")
    #endif

    /// Outcomes arrive in the order the jobs were issued. One that a newer job has overtaken is only recorded, so it
    /// cannot replace a later edit on screen.
    private func submit(showing preview: ((inout State) -> Void)? = nil, changesPages: Bool = false, isReload: Bool = false,
                        _ job: @escaping () -> Change) -> Bool
    {
        lastTicket += 1
        let ticket = lastTicket
        preview?(&shown)
        return worker.run(job) { [weak self] change in
            guard let self else { return false }
            lastJobSucceeded = change(&settled)
            if !isReload { unansweredFailure = lastJobSucceeded ? nil : settled.errorCode }
            else if settled.errorCode == nil { settled.errorCode = unansweredFailure }
            if lastJobSucceeded, changesPages { reloadNeeded = true }
            if ticket == lastTicket, shown != settled { shown = settled }
            return lastJobSucceeded
        }
    }

    /// Makes one edit and waits until the store has taken or refused it. A sheet that must keep its draft on a conflict
    /// closes on this result, not on the edit being accepted.
    func confirmed(_ edit: () -> Bool) async -> Bool {
        guard edit() else { return false }
        return await withCheckedContinuation { continuation in
            // Queued in the same turn as the edit, so no other job can report in between.
            _ = worker.run {} completion: {
                continuation.resume(returning: self.lastJobSucceeded); return true
            }
        }
    }

    /// The previous settings stay on screen until the new ones are read. Only a failure that is already on screen is
    /// answered: an edit that fails while a reload is queued stays reported until the next reload or stored edit.
    func reload() {
        inputErrorCode = nil
        if shown.errorCode != nil { unansweredFailure = nil }
        #if DEBUG
        if Self.failsFirstLoad, lastTicket == 0 {
            _ = submit(isReload: true) { { $0 = State(errorCode: "native-unavailable", isLoaded: true); return false } }
            return
        }
        #endif
        let store = store
        _ = submit(isReload: true) {
            let loaded = Self.load(store)
            return { $0 = loaded; return loaded.errorCode == nil }
        }
    }

    private nonisolated static func load(_ store: NativePolicyStore) -> State {
        var state = State(isLoaded: true)
        do {
            let loaded = try store.prepareAppState()
            state.snapshot = loaded.snapshot
            state.pending = loaded.pending
            state.cleanupNeeded = loaded.cleanupNeeded
            state.legacyRevision = loaded.legacyRevision
            state.errorCode = loaded.pendingErrorCode
        } catch let error as NativePolicyError where error.code == "native-settings-absent" {
            state.isMissing = true
        } catch { state.errorCode = code(error) }
        return state
    }

    /// Shows the edit at once under the revision it will be stored with, so the next edit builds on it.
    @discardableResult
    func save(_ policy: NativePolicy, expectedRevision: String?) -> Bool {
        let stored: NativePolicy
        do { stored = try NativePolicyStore.storedPolicy(policy) } catch { return refuse(Self.code(error)) }
        guard expectedRevision == snapshot?.revision else { return refuse("stale-settings") }
        let revision = UUID().uuidString
        let store = store
        return submit(showing: {
            $0.snapshot = NativePolicySnapshot(revision: revision, policy: stored, migrationReceipt: $0.snapshot?.migrationReceipt ?? .fresh)
        }, changesPages: true, {
            let result = Result { try store.savePolicy(policy, expectedRevision: expectedRevision, revision: revision) }
            return { state in
                switch result {
                    case let .success(snapshot):
                        state.snapshot = snapshot
                        state.errorCode = nil
                        state.isMissing = false
                        return true
                    case let .failure(error):
                        // An edit built on one that was never stored fails with it. The first failure is the one to report.
                        if state.errorCode == nil || expectedRevision == state.snapshot?.revision { state.errorCode = Self.code(error) }
                        return false
                }
            }
        })
    }

    func clearInputError() { inputErrorCode = nil }

    private func rejectInput(_ code: String) -> Bool { inputErrorCode = code; return false }

    /// Stops editing without asking the store.
    private func refuse(_ code: String) -> Bool {
        unansweredFailure = code
        settled.errorCode = code
        shown.errorCode = code
        return false
    }

    @discardableResult
    func addExcluded(_ input: String, expectedRevision: String?) -> Bool {
        inputErrorCode = nil
        guard var policy = snapshot?.policy else { return refuse("native-settings-absent") }
        guard let origin = try? NativeOrigin.normalize(input) else { return rejectInput("invalid-origin") }
        guard !policy.excludedOrigins.contains(origin) else { return rejectInput("duplicate-origin") }
        guard policy.excludedOrigins.count < 100 else { return rejectInput("site-limit") }
        policy.excludedOrigins.append(origin)
        return save(policy, expectedRevision: expectedRevision)
    }

    @discardableResult
    func removeExcluded(_ origin: String, expectedRevision: String?) -> Bool {
        guard var policy = snapshot?.policy else { return refuse("native-settings-absent") }
        policy.excludedOrigins.removeAll { $0 == origin }
        return save(policy, expectedRevision: expectedRevision)
    }

    /// Automatic filling is approved per origin: `approvedOrigin` from this edit, otherwise the origin the rule is already stored for.
    @discardableResult
    func saveSite(_ site: NativeSiteOverride, originalOrigin: String?, expectedRevision: String?, approvedOrigin: String? = nil) -> Bool {
        inputErrorCode = nil
        guard var policy = snapshot?.policy else { return refuse("native-settings-absent") }
        guard Self.selectableTriggers.contains(site.trigger), site.passwordPolicy?.isValid ?? true else { return rejectInput("native-invalid-settings") }
        guard let origin = try? NativeOrigin.normalize(site.origin) else { return rejectInput("invalid-origin") }
        var normalized = site
        normalized.origin = origin
        guard !policy.siteOverrides.contains(where: { $0.origin == origin && $0.origin != originalOrigin }) else { return rejectInput("duplicate-origin") }
        if let covered = approvedOrigin ?? originalOrigin, covered != origin {
            guard normalized.mode != "auto" else { return rejectInput(Self.approvalNeededCode) }
            normalized.autoApproved = false
        }
        if let originalOrigin {
            guard let index = policy.siteOverrides.firstIndex(where: { $0.origin == originalOrigin }) else {
                return refuse("stale-settings")
            }
            policy.siteOverrides[index] = normalized
        } else {
            guard policy.siteOverrides.count < 100 else { return rejectInput("site-limit") }
            policy.siteOverrides.append(normalized)
        }
        return save(policy, expectedRevision: expectedRevision)
    }

    @discardableResult
    func saveDefaults(_ behavior: NativeBehavior, expectedRevision: String?) -> Bool {
        guard var policy = snapshot?.policy else { return refuse("native-settings-absent") }
        guard Self.selectableTriggers.contains(behavior.trigger), behavior.passwordPolicy?.isValid ?? true else { return refuse("native-invalid-settings") }
        policy.defaultBehavior = behavior
        return save(policy, expectedRevision: expectedRevision)
    }

    @discardableResult
    func updateDefaults(_ change: (inout NativeBehavior) -> Void) -> Bool {
        guard canEdit, let current = snapshot else { return false }
        var behavior = current.policy.effectiveDefaultBehavior
        change(&behavior)
        guard let validated = try? behavior.validated(), Self.selectableTriggers.contains(validated.trigger) else { return false }
        if validated == current.policy.effectiveDefaultBehavior { return true }
        return saveDefaults(validated, expectedRevision: current.revision)
    }

    func newSiteOverride(origin: String) -> NativeSiteOverride {
        let behavior = snapshot?.policy.effectiveDefaultBehavior ?? .builtIn
        return NativeSiteOverride(origin: origin, trigger: behavior.trigger, mode: behavior.mode, autoApproved: behavior.autoApproved,
                                  fillPassword: behavior.fillPassword, fillTel: behavior.fillTel, nameStyle: behavior.nameStyle,
                                  passwordPolicy: behavior.passwordPolicy)
    }

    @discardableResult
    func removeSite(_ origin: String, expectedRevision: String?) -> Bool {
        guard var policy = snapshot?.policy else { return refuse("native-settings-absent") }
        policy.siteOverrides.removeAll { $0.origin == origin }
        return save(policy, expectedRevision: expectedRevision)
    }

    @discardableResult
    func adopt(_ candidate: NativeMigrationCandidate, expectedRevision: String?) -> Bool {
        let store = store
        return submit(changesPages: true) {
            let result = Result { try store.adoptPending(candidateId: candidate.candidateId, hash: candidate.hash,
                                                         sourceProfile: candidate.sourceProfile, expectedRevision: expectedRevision) }
            guard case let .success(snapshot) = result else { return Self.failure(result) }
            // Unreadable leftovers are offered for cleanup.
            let leftover = Result { try store.readPending() }
            return { state in
                state.snapshot = snapshot
                state.pending = (try? leftover.get()) ?? nil
                if case .failure = leftover { state.pending = candidate }
                state.cleanupNeeded = state.pending != nil
                state.errorCode = nil
                state.isMissing = false
                return true
            }
        }
    }

    @discardableResult
    func discard(_ candidate: NativeMigrationCandidate) -> Bool {
        let store = store
        return submit {
            let result = Result { try store.discardPending(candidateId: candidate.candidateId) }
            return { state in
                guard case let .failure(error) = result else {
                    state.pending = nil
                    state.errorCode = nil
                    state.cleanupNeeded = false
                    return true
                }
                // A leftover that cannot be removed does not block loaded settings.
                if state.snapshot == nil || state.errorCode != nil || !state.cleanupNeeded { state.errorCode = Self.code(error) }
                return false
            }
        }
    }

    @discardableResult
    func reset() -> Bool {
        let store = store
        return submit(changesPages: true) {
            let result = Result { try store.resetPolicy() }
            guard case let .success(snapshot) = result else { return Self.failure(result) }
            return { state in
                state = State(snapshot: snapshot, isLoaded: true)
                return true
            }
        }
    }

    private nonisolated static func failure(_ result: Result<some Any, Error>) -> Change {
        { state in
            if case let .failure(error) = result { state.errorCode = code(error) }
            return false
        }
    }

    private nonisolated static func code(_ error: Error) -> String { (error as? NativePolicyError)?.code ?? "native-unavailable" }
}
#endif
