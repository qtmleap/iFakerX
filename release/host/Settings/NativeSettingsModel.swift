import Foundation
#if canImport(Combine)
import Combine

@MainActor
final class NativeSettingsModel: ObservableObject {
    static let selectableTriggers = ["load", "focus"]
    static let approvalNeededCode = "auto-approval-needed"
    @Published private(set) var snapshot: NativePolicySnapshot?
    @Published private(set) var pending: NativeMigrationCandidate?
    /// A store or read failure. It stops editing until the settings are reloaded.
    @Published private(set) var errorCode: String?
    /// A rejected entry in an editor. The loaded settings stay valid and editable.
    @Published private(set) var inputErrorCode: String?
    @Published private(set) var reloadNeeded = false
    @Published private(set) var isMissing = false
    @Published private(set) var cleanupNeeded = false
    private(set) var legacyRevision: String?
    private let store: NativePolicyStore

    init(store: NativePolicyStore) { self.store = store }

    var canEdit: Bool { snapshot != nil && errorCode == nil }
    var settingsState: HostSettingsState { HostSettingsState(isLoaded: snapshot != nil, errorCode: errorCode) }
    /// A store failure has its own inline notice and outranks this reminder.
    var showsReloadNotice: Bool { reloadNeeded && errorCode == nil }

    func dismissReloadNotice() { reloadNeeded = false }

    func reload() {
        errorCode = nil
        inputErrorCode = nil
        isMissing = false
        snapshot = nil
        pending = nil
        cleanupNeeded = false
        legacyRevision = nil
        do { snapshot = try store.prepareForApp() }
        catch let error as NativePolicyError {
            switch error.code {
                case "native-settings-absent": isMissing = true
                case "migration-pending": legacyRevision = try? store.readSnapshot().revision
                default: errorCode = error.code
            }
        } catch { errorCode = "native-unavailable" }
        guard errorCode == nil else { return }
        do {
            pending = try store.readPending()
            cleanupNeeded = snapshot != nil && pending != nil
        } catch let error as NativePolicyError where error.code == "native-invalid-settings" && snapshot != nil {
        } catch { setError(error) }
    }

    @discardableResult
    func save(_ policy: NativePolicy, expectedRevision: String?) -> Bool {
        do {
            snapshot = try store.savePolicy(policy, expectedRevision: expectedRevision)
            errorCode = nil
            isMissing = false
            reloadNeeded = true
            return true
        } catch { setError(error); return false }
    }

    func clearInputError() { inputErrorCode = nil }

    private func rejectInput(_ code: String) -> Bool { inputErrorCode = code; return false }

    @discardableResult
    func addExcluded(_ input: String, expectedRevision: String?) -> Bool {
        inputErrorCode = nil
        guard var policy = snapshot?.policy else { errorCode = "native-settings-absent"; return false }
        guard let origin = try? NativeOrigin.normalize(input) else { return rejectInput("invalid-origin") }
        guard !policy.excludedOrigins.contains(origin) else { return rejectInput("duplicate-origin") }
        guard policy.excludedOrigins.count < 100 else { return rejectInput("site-limit") }
        policy.excludedOrigins.append(origin)
        return save(policy, expectedRevision: expectedRevision)
    }

    @discardableResult
    func removeExcluded(_ origin: String, expectedRevision: String?) -> Bool {
        guard var policy = snapshot?.policy else { errorCode = "native-settings-absent"; return false }
        policy.excludedOrigins.removeAll { $0 == origin }
        return save(policy, expectedRevision: expectedRevision)
    }

    /// Automatic filling is approved per origin: `approvedOrigin` from this edit, otherwise the origin the rule is already stored for.
    @discardableResult
    func saveSite(_ site: NativeSiteOverride, originalOrigin: String?, expectedRevision: String?, approvedOrigin: String? = nil) -> Bool {
        inputErrorCode = nil
        guard var policy = snapshot?.policy else { errorCode = "native-settings-absent"; return false }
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
                errorCode = "stale-settings"; return false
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
        guard var policy = snapshot?.policy else { errorCode = "native-settings-absent"; return false }
        guard Self.selectableTriggers.contains(behavior.trigger), behavior.passwordPolicy?.isValid ?? true else { errorCode = "native-invalid-settings"; return false }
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
        guard var policy = snapshot?.policy else { errorCode = "native-settings-absent"; return false }
        policy.siteOverrides.removeAll { $0.origin == origin }
        return save(policy, expectedRevision: expectedRevision)
    }

    @discardableResult
    func adopt(_ candidate: NativeMigrationCandidate, expectedRevision: String?) -> Bool {
        do {
            snapshot = try store.adoptPending(candidateId: candidate.candidateId, hash: candidate.hash,
                                              sourceProfile: candidate.sourceProfile, expectedRevision: expectedRevision)
            do { pending = try store.readPending(); cleanupNeeded = pending != nil }
            catch { pending = candidate; cleanupNeeded = true }
            errorCode = nil
            isMissing = false
            reloadNeeded = true
            return true
        } catch { setError(error); return false }
    }

    @discardableResult
    func discard(_ candidate: NativeMigrationCandidate) -> Bool {
        do { try store.discardPending(candidateId: candidate.candidateId); pending = nil; errorCode = nil; cleanupNeeded = false; return true }
        catch {
            if canEdit && cleanupNeeded { errorCode = nil }
            else { setError(error) }
            return false
        }
    }

    @discardableResult
    func reset() -> Bool {
        do {
            snapshot = try store.resetPolicy()
            pending = nil
            errorCode = nil
            isMissing = false
            reloadNeeded = true
            cleanupNeeded = false
            return true
        } catch { setError(error); return false }
    }

    private func setError(_ error: Error) {
        errorCode = (error as? NativePolicyError)?.code ?? "native-unavailable"
    }
}
#endif
