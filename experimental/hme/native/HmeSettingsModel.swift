#if IFAKERX_HME_PUBLIC || (DEBUG && IFAKERX_HME_EXPERIMENT)
import Foundation
#if canImport(Combine)
import Combine

enum HmeAvailability {
    static var supported: Bool {
        #if os(iOS)
        true
        #else
        false
        #endif
    }
}

enum HmeStrings {
    static func text(_ key: String, bundle: Bundle = .main) -> String {
        let language = Bundle.preferredLocalizations(from: ["en", "ja"], forPreferences: Locale.preferredLanguages).first ?? "en"
        guard let path = bundle.path(forResource: language, ofType: "lproj"), let localized = Bundle(path: path) else { return key }
        return localized.localizedString(forKey: key, value: key, table: "ExperimentalHme")
    }
}

@MainActor
final class HmeSettingsModel: ObservableObject {
    /// Everything read from or written to the store, published as one value so a view never sees half of an update.
    private struct State: Equatable {
        var enabled = false
        var canEdit = false
        var errorCode: String?
        var revision: String?
        var entries: [HmeCatalogEntry] = []
        var selectedId: String?
        var catalogRevision: String?
        var catalogErrorCode: String?
        var excludedOrigins: [String] = []
        var siteRulesRevision: String?
        var siteRulesErrorCode: String?
        /// A reload reads the documents again but does not finish a reset, so it keeps this.
        var resetFailed = false

        /// Unreadable documents fail closed: nothing stale stays visible or editable.
        mutating func load(_ result: Result<HmePreferences, Error>) {
            let value = try? result.get()
            enabled = value?.enabled ?? false; canEdit = value != nil; revision = value?.revision
            errorCode = value == nil ? "settings-unavailable" : nil
        }

        mutating func load(_ result: Result<HmeCatalog, Error>) {
            let value = try? result.get()
            entries = value?.entries ?? []; selectedId = value?.selectedId; catalogRevision = value?.revision
            catalogErrorCode = HmeSettingsModel.code(result, otherwise: "catalog-unavailable")
        }

        mutating func load(_ result: Result<HmeSiteRules, Error>) {
            let value = try? result.get()
            excludedOrigins = value?.excludedOrigins ?? []; siteRulesRevision = value?.revision
            siteRulesErrorCode = value == nil ? "site-rules-unavailable" : nil
        }
    }

    /// Applies the outcome of a store job and returns whether the job succeeded.
    private typealias Change = (inout State) -> Bool

    /// What views read. It may already contain edits whose save is still queued.
    @Published private var shown = State()
    /// What the finished jobs established. It replaces `shown` once no newer job is outstanding.
    private var settled = State()
    private var lastTicket = 0
    private var lastJobSucceeded = true
    /// The entered site was refused. The stored list stays valid and editable.
    @Published private(set) var siteRulesInputErrorCode: String?
    var enabled: Bool { shown.enabled }
    var canEdit: Bool { shown.canEdit }
    var errorCode: String? { shown.errorCode }
    var resetFailed: Bool { shown.resetFailed }
    var entries: [HmeCatalogEntry] { shown.entries }
    var selectedId: String? { shown.selectedId }
    var catalogErrorCode: String? { shown.catalogErrorCode }
    var excludedOrigins: [String] { shown.excludedOrigins }
    var canEditSiteRules: Bool { shown.siteRulesRevision != nil }
    /// The stored rules could not be read or saved.
    var siteRulesErrorCode: String? { shown.siteRulesErrorCode }
    var selectedAddress: String? { entries.first { $0.id == selectedId }?.address }
    var canAddAddress: Bool { enabled && canEdit && catalogRevision != nil }
    var isFull: Bool { entries.count >= NativeHmeStore.maxManagedAliases }
    var canAddMoreAddresses: Bool { canAddAddress && !isFull }
    var catalogMessageKey: String? {
        guard let catalogErrorCode else { return nil }
        return ["invalid-address": "hme-invalid-address", "catalog-full": "hme-alias-limit", "settings-changed": "hme-catalog-changed"][catalogErrorCode] ?? "hme-catalog-error"
    }

    var setupRevision: HmeSetupRevision? {
        guard canAddAddress, let catalogRevision, let revision else { return nil }
        return HmeSetupRevision(catalog: catalogRevision, preferences: revision)
    }

    private var revision: String? { shown.revision }
    private var catalogRevision: String? { shown.catalogRevision }
    private let store: NativeHmeStore
    private let supported: Bool
    private let worker: NativeStoreWorker

    /// File work runs on `worker`, so no call below blocks the main thread. A `Bool` result reports whether the edit was
    /// accepted; a change that the store refuses later is taken back and reported in the matching error code.
    init(store: NativeHmeStore, supported: Bool = HmeAvailability.supported, worker: NativeStoreWorker = NativeStoreWorker(label: "hme")) {
        self.store = store
        self.supported = supported
        self.worker = worker
        reload()
    }

    /// Outcomes arrive in the order the jobs were issued. One that a newer job has overtaken is only recorded, so it
    /// cannot replace a later edit on screen.
    private func submit(showing preview: ((inout State) -> Void)? = nil, _ job: @escaping () -> Change) -> Bool {
        lastTicket += 1
        let ticket = lastTicket
        preview?(&shown)
        return worker.run(job) { [weak self] change in
            guard let self else { return false }
            lastJobSucceeded = change(&settled)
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

    /// The previous values stay on screen until the new ones are read.
    func reload() {
        guard supported else {
            shown = State(errorCode: "unsupported"); siteRulesInputErrorCode = nil
            return
        }
        let store = store
        _ = submit { Self.readAll(store) }
    }

    private nonisolated static func readAll(_ store: NativeHmeStore) -> Change {
        let catalog = Result { try store.readCatalog() }
        let preferences = Result { try store.readPreferences() }
        let rules = Result { try store.readSiteRules() }
        return { $0.load(catalog); $0.load(preferences); $0.load(rules); return true }
    }

    private nonisolated static func code(_ result: Result<some Any, Error>, otherwise fallback: String) -> String? {
        guard case let .failure(error) = result else { return nil }
        return (error as? HmeError)?.code ?? fallback
    }

    /// Turns HME off, forgets every saved address and clears the excluded sites.
    @discardableResult
    func reset() -> Bool {
        dismissResetFailure()
        // An OS without HME has nothing stored, so this must not hold back the app reset.
        guard supported else { return true }
        siteRulesInputErrorCode = nil
        let store = store
        return submit {
            guard let (preferences, catalog, rules) = try? store.reset() else {
                let current = Self.readAll(store)
                return { _ = current(&$0); $0.errorCode = "settings-unavailable"; $0.resetFailed = true; return false }
            }
            return { $0.load(.success(preferences)); $0.load(.success(catalog)); $0.load(.success(rules)); $0.resetFailed = false; return true }
        }
    }

    func dismissResetFailure() {
        settled.resetFailed = false
        shown.resetFailed = false
    }

    func addAndSelect(_ address: String, expectedRevision: HmeSetupRevision? = nil) -> Bool {
        guard canAddAddress, let catalogRevision, let revision else { return false }
        let current = HmeSetupRevision(catalog: catalogRevision, preferences: revision)
        let pinned = expectedRevision ?? current
        // A reload may have refreshed the model while the setup stayed open.
        guard pinned == current else { return refuseCatalog("settings-changed") }
        guard let normalized = hmeNormalizeAddress(address) else { return refuseCatalog("invalid-address") }
        guard !isFull || entries.contains(where: { $0.address == normalized }) else { return refuseCatalog("catalog-full") }
        return changeCatalog { store in
            try store.appendAndSelect(address, expectedRevision: pinned.catalog, expectedPreferencesRevision: pinned.preferences)
        }
    }

    func select(_ id: String) {
        guard supported, let catalogRevision else { return }
        let revision = Self.newRevision()
        // Choosing the selected address again stores nothing, so the revision stays.
        let preview: (inout State) -> Void = { $0.selectedId = id; $0.catalogRevision = revision }
        _ = changeCatalog(showing: id == selectedId ? nil : preview) { store in
            try store.select(id, expectedRevision: catalogRevision, revision: revision)
        }
    }

    func remove(_ id: String) {
        guard supported, let catalogRevision else { return }
        let revision = Self.newRevision()
        _ = changeCatalog(showing: {
            $0.entries.removeAll { $0.id == id }
            if $0.selectedId == id { $0.selectedId = nil }
            $0.catalogRevision = revision
        }) { store in try store.remove(id, expectedRevision: catalogRevision, revision: revision) }
    }

    private nonisolated static func newRevision() -> String { UUID().uuidString.lowercased() }

    /// Reports a refusal that needs no store access.
    private func refuseCatalog(_ code: String) -> Bool {
        settled.catalogErrorCode = code
        shown.catalogErrorCode = code
        return false
    }

    /// A refused change shows what is stored now next to the reason.
    private func changeCatalog(showing preview: ((inout State) -> Void)? = nil, _ action: @escaping (NativeHmeStore) throws -> HmeCatalog) -> Bool {
        let store = store
        return submit(showing: preview) {
            let result = Result { try action(store) }
            guard let code = Self.code(result, otherwise: "catalog-unavailable") else { return { $0.load(result); return true } }
            let catalog = Result { try store.readCatalog() }
            let preferences = Result { try store.readPreferences() }
            return {
                $0.load(catalog); $0.load(preferences)
                $0.catalogErrorCode = $0.catalogErrorCode ?? code
                return false
            }
        }
    }

    func setEnabled(_ value: Bool) {
        guard canEdit, let expected = revision else { return }
        let revision = Self.newRevision()
        let store = store
        _ = submit(showing: { $0.enabled = value; $0.revision = revision }, {
            let result = Result { try store.setEnabled(value, expectedRevision: expected, revision: revision) }
            if case .success = result { return { $0.load(result); return true } }
            let current = Self.readAll(store)
            return { _ = current(&$0); $0.errorCode = "settings-unavailable"; $0.canEdit = false; return false }
        })
    }

    func clearSiteRulesInputError() { siteRulesInputErrorCode = nil }

    @discardableResult
    func addExcludedOrigin(_ input: String) -> Bool {
        guard supported, let expected = shown.siteRulesRevision else { return false }
        guard let origin = try? NativeOrigin.normalize(input) else { return refuseOrigin("invalid-origin") }
        guard !excludedOrigins.contains(origin) else { return refuseOrigin("duplicate-origin") }
        guard excludedOrigins.count < NativeHmeStore.maxExcludedOrigins else { return refuseOrigin("site-limit") }
        return changeSiteRules(to: (excludedOrigins + [origin]).sorted()) { store, revision in
            try store.addExcludedOrigin(origin, expectedRevision: expected, revision: revision)
        }
    }

    @discardableResult
    func removeExcludedOrigin(_ origin: String) -> Bool {
        guard supported, let expected = shown.siteRulesRevision else { return false }
        return changeSiteRules(to: excludedOrigins.filter { $0 != origin }) { store, revision in
            try store.removeExcludedOrigin(origin, expectedRevision: expected, revision: revision)
        }
    }

    private func refuseOrigin(_ code: String) -> Bool { siteRulesInputErrorCode = code; return false }

    private func changeSiteRules(to origins: [String], _ action: @escaping (NativeHmeStore, String) throws -> HmeSiteRules) -> Bool {
        siteRulesInputErrorCode = nil
        let revision = Self.newRevision()
        let store = store
        return submit(showing: { $0.excludedOrigins = origins; $0.siteRulesRevision = revision }, {
            let result = Result { try action(store, revision) }
            guard let code = Self.code(result, otherwise: "site-rules-unavailable") else { return { $0.load(result); return true } }
            let current = Result { try store.readSiteRules() }
            return { $0.load(current); $0.siteRulesErrorCode = code; return false }
        })
    }
}
#endif
#endif
