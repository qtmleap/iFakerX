#if IFAKERX_HME_PUBLIC || (DEBUG && IFAKERX_HME_EXPERIMENT)
import Foundation

/// Sites where the selected address is never used, although dummy data still is.
struct HmeSiteRules: Equatable {
    let schemaVersion = 1
    let revision: String
    let excludedOrigins: [String]
    var dictionary: [String: Any] { ["schemaVersion": schemaVersion, "revision": revision, "excludedOrigins": excludedOrigins] }
}

/// Explicit management of several saved addresses. Every change is refused unless the caller saw the current revision.
/// A caller may name the new `revision`, so its next change can already be pinned to it while this one is queued.
extension NativeHmeStore {
    /// Limit for new entries. Readers still accept the 50 that earlier versions could store.
    static let maxManagedAliases = 16

    func appendAndSelect(_ input: String, expectedRevision: String, expectedPreferencesRevision: String? = nil) throws -> HmeCatalog {
        guard let address = hmeNormalizeAddress(input) else { throw HmeError("invalid-address") }
        return try changeCatalog(expectedRevision: expectedRevision, expectedPreferencesRevision: expectedPreferencesRevision) { current in
            if let existing = current.entries.first(where: { $0.address == address }) {
                if current.selectedId == existing.id { return current }
                return HmeCatalog(revision: UUID().uuidString.lowercased(), entries: current.entries, selectedId: existing.id)
            }
            guard current.entries.count < Self.maxManagedAliases else { throw HmeError("catalog-full") }
            let entry = HmeCatalogEntry(id: UUID().uuidString.lowercased(), address: address)
            return HmeCatalog(revision: UUID().uuidString.lowercased(), entries: current.entries + [entry], selectedId: entry.id)
        }
    }

    func select(_ id: String, expectedRevision: String, revision: String = UUID().uuidString.lowercased()) throws -> HmeCatalog {
        guard hmeIsUUID(id) else { throw HmeError("invalid-request") }
        return try changeCatalog(expectedRevision: expectedRevision) { current in
            guard current.entries.contains(where: { $0.id == id }) else { throw HmeError("invalid-request") }
            if current.selectedId == id { return current }
            return HmeCatalog(revision: revision, entries: current.entries, selectedId: id)
        }
    }

    /// Removing the selected address leaves nothing selected, so another address is never disclosed without a choice.
    func remove(_ id: String, expectedRevision: String, revision: String = UUID().uuidString.lowercased()) throws -> HmeCatalog {
        guard hmeIsUUID(id) else { throw HmeError("invalid-request") }
        return try changeCatalog(expectedRevision: expectedRevision) { current in
            guard current.entries.contains(where: { $0.id == id }) else { throw HmeError("invalid-request") }
            return HmeCatalog(revision: revision, entries: current.entries.filter { $0.id != id },
                              selectedId: current.selectedId == id ? nil : current.selectedId)
        }
    }

    /// Condenses the catalog to one selected entry.
    func replaceSelectedAddress(_ input: String, expectedRevision: String, expectedPreferencesRevision: String? = nil) throws -> HmeCatalog {
        guard let address = hmeNormalizeAddress(input) else { throw HmeError("invalid-address") }
        return try changeCatalog(expectedRevision: expectedRevision, expectedPreferencesRevision: expectedPreferencesRevision) { current in
            let id = current.entries.first { $0.address == address }?.id ?? UUID().uuidString.lowercased()
            if current.entries.count == 1 && current.entries[0].id == id && current.selectedId == id { return current }
            return HmeCatalog(revision: UUID().uuidString.lowercased(), entries: [HmeCatalogEntry(id: id, address: address)], selectedId: id)
        }
    }

    /// Returning the catalog unchanged from `change` writes nothing and keeps its revision.
    private func changeCatalog(expectedRevision: String, expectedPreferencesRevision: String? = nil,
                               _ change: (HmeCatalog) throws -> HmeCatalog) throws -> HmeCatalog
    {
        guard hmeIsUUID(expectedRevision) else { throw HmeError("invalid-request") }
        return try locked("catalog") { directory in
            let current = try catalog(directory)
            guard current.revision == expectedRevision else { throw HmeError("settings-changed") }
            func commit() throws -> HmeCatalog {
                let next = try change(current)
                if next != current { try saveCatalog(next, directory) }
                return next
            }
            guard let expectedPreferencesRevision else { return try commit() }
            // Holding both locks keeps OFF from landing before the save.
            return try locked("settings") { _ in
                guard try preferences(directory) == HmePreferences(revision: expectedPreferencesRevision, enabled: true) else { throw HmeError("settings-changed") }
                return try commit()
            }
        }
    }
}

/// Per-site exclusions live in their own document, so the settings and catalog schemas the keyboard reads stay unchanged.
extension NativeHmeStore {
    static let maxExcludedOrigins = 100
    private static let siteRulesFile = "hme-site-rules.v1.json"

    /// Anything but a missing or fully valid document is refused: a lost exclusion would disclose the address.
    private func siteRules(_ directory: URL) throws -> HmeSiteRules {
        let url = directory.appendingPathComponent(Self.siteRulesFile)
        do {
            guard let data = try io.read(url) else {
                let value = HmeSiteRules(revision: UUID().uuidString.lowercased(), excludedOrigins: [])
                try save(value.dictionary, to: url)
                return value
            }
            let value = try object(data)
            guard Set(value.keys) == ["schemaVersion", "revision", "excludedOrigins"], hmeIsOne(value["schemaVersion"]),
                  let revision = value["revision"] as? String, hmeIsUUID(revision), revision == revision.lowercased(),
                  let origins = value["excludedOrigins"] as? [String], origins.count <= Self.maxExcludedOrigins,
                  origins == Set(origins).sorted(),
                  origins.allSatisfy({ (try? NativeOrigin.normalize($0)) == $0 }) else { throw HmeError("site-rules-unavailable") }
            return HmeSiteRules(revision: revision, excludedOrigins: origins)
        } catch { throw HmeError("site-rules-unavailable") }
    }

    func readSiteRules() throws -> HmeSiteRules { try locked("site-rules") { try siteRules($0) } }

    func addExcludedOrigin(_ input: String, expectedRevision: String, revision: String = UUID().uuidString.lowercased()) throws -> HmeSiteRules {
        guard let origin = try? NativeOrigin.normalize(input) else { throw HmeError("invalid-origin") }
        return try changeSiteRules(expectedRevision: expectedRevision, revision: revision) { origins in
            guard !origins.contains(origin) else { throw HmeError("duplicate-origin") }
            guard origins.count < Self.maxExcludedOrigins else { throw HmeError("site-limit") }
            return (origins + [origin]).sorted()
        }
    }

    func removeExcludedOrigin(_ origin: String, expectedRevision: String, revision: String = UUID().uuidString.lowercased()) throws -> HmeSiteRules {
        try changeSiteRules(expectedRevision: expectedRevision, revision: revision) { origins in
            guard origins.contains(origin) else { throw HmeError("invalid-request") }
            return origins.filter { $0 != origin }
        }
    }

    private func changeSiteRules(expectedRevision: String, revision: String,
                                 _ change: ([String]) throws -> [String]) throws -> HmeSiteRules
    {
        guard hmeIsUUID(expectedRevision) else { throw HmeError("invalid-request") }
        return try locked("site-rules") { directory in
            let current = try siteRules(directory)
            guard current.revision == expectedRevision else { throw HmeError("settings-changed") }
            let next = try HmeSiteRules(revision: revision, excludedOrigins: change(current.excludedOrigins))
            do { try save(next.dictionary, to: directory.appendingPathComponent(Self.siteRulesFile)) }
            catch { throw HmeError("site-rules-unavailable") }
            return next
        }
    }

    func readPreferencesWithRules() throws -> (HmePreferences, HmeSiteRules) {
        try locked("settings") { directory in
            try locked("site-rules") { _ in try (preferences(directory), siteRules(directory)) }
        }
    }

    func readSelectionWithRules(catalogRevision: String? = nil, preferencesRevision: String? = nil,
                                siteRulesRevision: String? = nil) throws -> (HmePreferences, HmeCatalog, HmeSiteRules)
    {
        try locked("catalog") { directory in
            try locked("settings") { _ in
                try locked("site-rules") { _ in
                    let settings = try preferences(directory)
                    let current = try catalog(directory)
                    let rules = try siteRules(directory)
                    // The second read catches a writer that ignored the locks.
                    guard catalogRevision == nil || catalogRevision == current.revision,
                          preferencesRevision == nil || preferencesRevision == settings.revision,
                          siteRulesRevision == nil || siteRulesRevision == rules.revision,
                          try preferences(directory) == settings else { throw HmeError("settings-changed") }
                    return (settings, current, rules)
                }
            }
        }
    }
}

extension NativeHmeStore {
    /// Turns HME off, forgets every saved address and clears the excluded sites. Damaged documents are replaced too.
    /// All three locks are held, so no reader sees a partial reset. The switch goes OFF first and the exclusions go last:
    /// if a write fails or the app is stopped in between, what is left never discloses an address.
    func reset() throws -> (HmePreferences, HmeCatalog, HmeSiteRules) {
        try locked("catalog") { directory in
            try locked("settings") { _ in
                try locked("site-rules") { _ in
                    func revision() -> String { UUID().uuidString.lowercased() }
                    let preferences = HmePreferences(revision: revision(), enabled: false)
                    do { try save(preferences.dictionary, to: directory.appendingPathComponent("hme-settings.v1.json")) }
                    catch { throw HmeError("settings-unavailable") }
                    let catalog = HmeCatalog(revision: revision(), entries: [], selectedId: nil)
                    try saveCatalog(catalog, directory)
                    let rules = HmeSiteRules(revision: revision(), excludedOrigins: [])
                    do { try save(rules.dictionary, to: directory.appendingPathComponent(Self.siteRulesFile)) }
                    catch { throw HmeError("site-rules-unavailable") }
                    return (preferences, catalog, rules)
                }
            }
        }
    }
}
#endif
