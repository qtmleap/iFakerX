import Foundation
#if canImport(Combine)
import Combine

enum HmeAvailability {
    static var supported: Bool {
        #if os(iOS)
        if #available(iOS 17.0, *) { return true }
        #endif
        return false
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
    @Published private(set) var enabled = false
    @Published private(set) var canEdit = false
    @Published private(set) var errorCode: String?
    @Published private(set) var entries: [HmeCatalogEntry] = []
    @Published private(set) var selectedId: String?
    @Published private(set) var catalogErrorCode: String?
    @Published private(set) var excludedOrigins: [String] = []
    @Published private(set) var canEditSiteRules = false
    /// The stored rules could not be read or saved.
    @Published private(set) var siteRulesErrorCode: String?
    /// The entered site was refused. The stored list stays valid and editable.
    @Published private(set) var siteRulesInputErrorCode: String?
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

    private var revision: String?
    private var catalogRevision: String?
    private var siteRulesRevision: String?
    private let store: NativeHmeStore
    private let supported: Bool

    init(store: NativeHmeStore, supported: Bool = HmeAvailability.supported) {
        self.store = store
        self.supported = supported
        reload()
    }

    func reload() {
        guard supported else {
            enabled = false; canEdit = false; revision = nil; catalogRevision = nil
            entries = []; selectedId = nil; errorCode = "unsupported"
            clearSiteRules(); siteRulesErrorCode = nil; siteRulesInputErrorCode = nil
            return
        }
        if !apply({ try store.readCatalog() }) { clearCatalog() }
        reloadPreferences()
        reloadSiteRules()
    }

    private func reloadPreferences() {
        do {
            let value = try store.readPreferences()
            enabled = value.enabled; revision = value.revision; canEdit = true; errorCode = nil
        } catch {
            enabled = false; canEdit = false; revision = nil; errorCode = "settings-unavailable"
        }
    }

    @discardableResult
    private func apply(_ action: () throws -> HmeCatalog) -> Bool {
        do {
            let value = try action()
            entries = value.entries; selectedId = value.selectedId; catalogRevision = value.revision; catalogErrorCode = nil
            return true
        } catch let error as HmeError {
            catalogErrorCode = error.code
        } catch { catalogErrorCode = "catalog-unavailable" }
        return false
    }

    private func clearCatalog() { entries = []; selectedId = nil; catalogRevision = nil }

    private func refreshAfterFailure() {
        let code = catalogErrorCode
        if apply({ try store.readCatalog() }) { catalogErrorCode = code } else { clearCatalog() }
        reloadPreferences()
    }

    func addAndSelect(_ address: String, expectedRevision: HmeSetupRevision? = nil) -> Bool {
        guard canAddAddress, let catalogRevision, let revision else { return false }
        let current = HmeSetupRevision(catalog: catalogRevision, preferences: revision)
        let pinned = expectedRevision ?? current
        // A reload may have refreshed the model while the setup stayed open.
        guard pinned == current else {
            catalogErrorCode = "settings-changed"
            return false
        }
        if apply({ try store.appendAndSelect(address, expectedRevision: pinned.catalog, expectedPreferencesRevision: pinned.preferences) }) { return true }
        if catalogErrorCode != "invalid-address" { refreshAfterFailure() }
        return false
    }

    func select(_ id: String) { change { try store.select(id, expectedRevision: $0) } }

    func remove(_ id: String) { change { try store.remove(id, expectedRevision: $0) } }

    private func change(_ action: (String) throws -> HmeCatalog) {
        guard supported, let catalogRevision, !apply({ try action(catalogRevision) }) else { return }
        refreshAfterFailure()
    }

    func setEnabled(_ value: Bool) {
        guard canEdit, let revision else { return }
        do {
            let saved = try store.setEnabled(value, expectedRevision: revision)
            self.revision = saved.revision; enabled = saved.enabled; errorCode = nil
        } catch {
            reload()
            errorCode = "settings-unavailable"
            canEdit = false
        }
    }

    func clearSiteRulesInputError() { siteRulesInputErrorCode = nil }

    @discardableResult
    func addExcludedOrigin(_ input: String) -> Bool {
        changeSiteRules { try store.addExcludedOrigin(input, expectedRevision: $0) }
    }

    @discardableResult
    func removeExcludedOrigin(_ origin: String) -> Bool {
        changeSiteRules { try store.removeExcludedOrigin(origin, expectedRevision: $0) }
    }

    private func changeSiteRules(_ action: (String) throws -> HmeSiteRules) -> Bool {
        guard supported, let siteRulesRevision else { return false }
        siteRulesInputErrorCode = nil
        do {
            try adopt(action(siteRulesRevision))
            return true
        } catch {
            let code = (error as? HmeError)?.code ?? "site-rules-unavailable"
            if ["invalid-origin", "duplicate-origin", "site-limit"].contains(code) {
                siteRulesInputErrorCode = code
            } else {
                reloadSiteRules()
                siteRulesErrorCode = code
            }
            return false
        }
    }

    private func reloadSiteRules() {
        do { try adopt(store.readSiteRules()) } catch {
            clearSiteRules()
            siteRulesErrorCode = "site-rules-unavailable"
        }
    }

    private func adopt(_ rules: HmeSiteRules) {
        excludedOrigins = rules.excludedOrigins; siteRulesRevision = rules.revision
        canEditSiteRules = true; siteRulesErrorCode = nil
    }

    private func clearSiteRules() { excludedOrigins = []; siteRulesRevision = nil; canEditSiteRules = false }
}
#endif
