import Foundation

func require(_ condition: @autoclosure () throws -> Bool, _ message: String) {
    do { if try condition() { return } } catch {}
    FileHandle.standardError.write(Data((message + "\n").utf8)); exit(1)
}

func rejects(_ expected: String, _ message: String, _ body: () throws -> Void) {
    do { try body() } catch let error as HmeError {
        return require(error.code == expected, message + ": wrong error " + error.code)
    } catch { return require(false, message + ": unexpected error") }
    require(false, message + ": expected " + expected)
}

/// The Node harness owns this directory, so fixtures are removed even after exit(1), a crash or a timeout.
let fixtureBase = ProcessInfo.processInfo.environment["IFAKERX_TEST_FIXTURE_ROOT"]
    .map { URL(fileURLWithPath: $0, isDirectory: true) } ?? FileManager.default.temporaryDirectory
let root = fixtureBase.appendingPathComponent(UUID().uuidString)
defer { try? FileManager.default.removeItem(at: root) }
func makeStore(_ name: String, io: HmeFileIO = HmeSystemIO()) throws -> (URL, NativeHmeStore) {
    let directory = root.appendingPathComponent(name)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    return (directory, NativeHmeStore(directory: directory, io: io))
}

func stale() -> String { UUID().uuidString.lowercased() }
struct FailedWriteIO: HmeFileIO {
    func read(_ url: URL) throws -> Data? { try HmeSystemIO().read(url) }
    func write(_ data: Data, to url: URL) throws { throw HmeError("journal-unavailable") }
}

func exerciseAliases() throws {
    let (directory, store) = try makeStore("aliases")
    let empty = try store.readCatalog()
    rejects("invalid-address", "Invalid address") { _ = try store.appendAndSelect("a@example.org", expectedRevision: empty.revision) }
    rejects("invalid-request", "Malformed revision") { _ = try store.appendAndSelect("a@icloud.com", expectedRevision: "nope") }
    rejects("settings-changed", "Stale append") { _ = try store.appendAndSelect("a@icloud.com", expectedRevision: stale()) }
    require(try store.readCatalog() == empty, "Refused appends store nothing")

    let one = try store.appendAndSelect(" A@iCloud.com ", expectedRevision: empty.revision)
    let two = try store.appendAndSelect("b@icloud.com", expectedRevision: one.revision)
    require(two.entries.map(\.address) == ["a@icloud.com", "b@icloud.com"] && two.selectedAddress == "b@icloud.com", "Append keeps earlier addresses and selects the new one")
    require(try store.appendAndSelect("b@icloud.com", expectedRevision: two.revision) == two, "Appending the selected address is idempotent")
    let back = try store.appendAndSelect("a@icloud.com", expectedRevision: two.revision)
    require(back.entries == two.entries && back.selectedAddress == "a@icloud.com" && back.revision != two.revision, "Appending a saved address only selects it")

    rejects("settings-changed", "Stale select") { _ = try store.select(two.entries[1].id, expectedRevision: two.revision) }
    rejects("invalid-request", "Unknown select") { _ = try store.select(stale(), expectedRevision: back.revision) }
    require(try store.select(back.selectedId!, expectedRevision: back.revision) == back, "Selecting the selected address writes nothing")
    let switched = try store.select(two.entries[1].id, expectedRevision: back.revision)
    require(switched.selectedAddress == "b@icloud.com" && switched.entries == two.entries, "Select switches the default only")

    rejects("settings-changed", "Stale remove") { _ = try store.remove(two.entries[0].id, expectedRevision: back.revision) }
    rejects("invalid-request", "Unknown remove") { _ = try store.remove(stale(), expectedRevision: switched.revision) }
    rejects("catalog-unavailable", "Failed remove") { _ = try NativeHmeStore(directory: directory, io: FailedWriteIO()).remove(two.entries[0].id, expectedRevision: switched.revision) }
    require(try store.readCatalog() == switched, "Refused changes keep the catalog")
    let kept = try store.remove(two.entries[0].id, expectedRevision: switched.revision)
    require(kept.entries.count == 1 && kept.selectedAddress == "b@icloud.com", "Removing another address keeps the selection")
    let third = try store.appendAndSelect("c@icloud.com", expectedRevision: kept.revision)
    let cleared = try store.remove(third.selectedId!, expectedRevision: third.revision)
    require(cleared.entries.map(\.address) == ["b@icloud.com"] && cleared.selectedId == nil, "Removing the selected address never picks another one")

    let off = try store.readPreferences()
    rejects("settings-changed", "Append while OFF") { _ = try store.appendAndSelect("d@icloud.com", expectedRevision: cleared.revision, expectedPreferencesRevision: off.revision) }
    let on = try store.setEnabled(true, expectedRevision: off.revision)
    rejects("settings-changed", "Append with stale settings") { _ = try store.appendAndSelect("d@icloud.com", expectedRevision: cleared.revision, expectedPreferencesRevision: off.revision) }
    require(try store.readCatalog() == cleared, "Stale settings store nothing")
    _ = try store.appendAndSelect("d@icloud.com", expectedRevision: cleared.revision, expectedPreferencesRevision: on.revision)
}

func exerciseAliasLimit() throws {
    let (_, store) = try makeStore("limit")
    var catalog = try store.readCatalog()
    for index in 0 ..< NativeHmeStore.maxManagedAliases { catalog = try store.appendAndSelect("user\(index)@icloud.com", expectedRevision: catalog.revision) }
    rejects("catalog-full", "Seventeenth address") { _ = try store.appendAndSelect("extra@icloud.com", expectedRevision: catalog.revision) }
    require(try store.readCatalog() == catalog && catalog.entries.count == 16, "A full catalog is unchanged")
    require(try store.appendAndSelect("user3@icloud.com", expectedRevision: catalog.revision).selectedAddress == "user3@icloud.com", "Saved addresses stay selectable at the limit")
    // Earlier versions could store up to 50.
    for index in 16 ..< 50 { catalog = try store.addAndSelect("user\(index)@icloud.com") }
    rejects("catalog-full", "Legacy catalog over the limit") { _ = try store.appendAndSelect("extra@icloud.com", expectedRevision: catalog.revision) }
    let selected = try store.select(catalog.entries[40].id, expectedRevision: catalog.revision)
    require(try store.remove(catalog.entries[0].id, expectedRevision: selected.revision).entries.count == 49, "A legacy catalog can still be reduced")
}

func exerciseRules() throws {
    let (directory, store) = try makeStore("rules")
    let empty = try store.readSiteRules()
    require(empty.excludedOrigins.isEmpty && hmeIsUUID(empty.revision), "Rules start empty")
    require(try store.readSiteRules() == empty, "Missing rules create a stable revision")
    for bad in ["", "http://bad.example.org", "https://", "https://localhost", "https://user@site.example.org", "https://*.example.org", "site.example.org"] {
        rejects("invalid-origin", "Invalid origin " + bad) { _ = try store.addExcludedOrigin(bad, expectedRevision: empty.revision) }
    }
    rejects("invalid-request", "Malformed rules revision") { _ = try store.addExcludedOrigin("https://a.example.org", expectedRevision: "nope") }
    rejects("settings-changed", "Stale rules") { _ = try store.addExcludedOrigin("https://a.example.org", expectedRevision: stale()) }
    require(try store.readSiteRules() == empty, "Refused rules store nothing")
    let one = try store.addExcludedOrigin(" HTTPS://Shop.Example.org:443/login?next=1#top ", expectedRevision: empty.revision)
    require(one.excludedOrigins == ["https://shop.example.org"] && one.revision != empty.revision, "Only the canonical origin is stored")
    rejects("duplicate-origin", "Duplicate") { _ = try store.addExcludedOrigin("https://shop.example.org/other", expectedRevision: one.revision) }
    let two = try store.addExcludedOrigin("https://bank.example.org:8443", expectedRevision: one.revision)
    require(two.excludedOrigins == ["https://bank.example.org:8443", "https://shop.example.org"], "Origins are sorted and keep a custom port")
    rejects("settings-changed", "Stale rule removal") { _ = try store.removeExcludedOrigin("https://shop.example.org", expectedRevision: one.revision) }
    rejects("invalid-request", "Unknown rule removal") { _ = try store.removeExcludedOrigin("https://none.example.org", expectedRevision: two.revision) }
    rejects("site-rules-unavailable", "Failed rule write") { _ = try NativeHmeStore(directory: directory, io: FailedWriteIO()).removeExcludedOrigin("https://shop.example.org", expectedRevision: two.revision) }
    require(try store.readSiteRules() == two, "Refused rule changes keep the document")
    var rules = try store.removeExcludedOrigin("https://shop.example.org", expectedRevision: two.revision)
    require(rules.excludedOrigins == ["https://bank.example.org:8443"], "Remove deletes one origin")
    for index in 1 ..< NativeHmeStore.maxExcludedOrigins { rules = try store.addExcludedOrigin("https://site\(index).example.org", expectedRevision: rules.revision) }
    rejects("site-limit", "Origin 101") { _ = try store.addExcludedOrigin("https://overflow.example.org", expectedRevision: rules.revision) }
    require(try store.readSiteRules() == rules && rules.excludedOrigins.count == 100, "A full list is unchanged")
}

/// A damaged document must stop disclosure instead of reading as "nothing excluded".
func exerciseDamagedRules() throws {
    let (directory, store) = try makeStore("damaged")
    _ = try store.setEnabled(true, expectedRevision: store.readPreferences().revision)
    _ = try store.addAndSelect("kept@icloud.com")
    let revision = try store.readSiteRules().revision
    let file = directory.appendingPathComponent("hme-site-rules.v1.json")
    func document(_ origins: String, schema: String = "1", revision text: String? = nil, extra: String = "") -> String {
        "{\"schemaVersion\":\(schema),\"revision\":\"\(text ?? revision)\",\"excludedOrigins\":\(origins)\(extra)}"
    }
    let many = "[" + (100 ..< 201).map { "\"https://s\($0).example.org\"" }.joined(separator: ",") + "]"
    let damaged = ["", "{", "[]", document("[]", schema: "2"), document("[]", schema: "true"), document("[]", revision: "bad"), document("[]", revision: revision.uppercased()),
                   document("[]", extra: ",\"extra\":1"), document("null"), document("[1]"), document("{}"), document(many), document("[\"http://a.example.org\"]"),
                   document("[\"https://A.example.org\"]"), document("[\"https://a.example.org/\"]"), document("[\"https://a.example.org:443\"]"),
                   document("[\"https://a.example.org\",\"https://a.example.org\"]"), document("[\"https://b.example.org\",\"https://a.example.org\"]")]
    for text in damaged {
        try Data(text.utf8).write(to: file)
        rejects("site-rules-unavailable", "Read " + text) { _ = try store.readSiteRules() }
        rejects("site-rules-unavailable", "Write " + text) { _ = try store.addExcludedOrigin("https://new.example.org", expectedRevision: revision) }
        for operation in ["get-preferences", "get-selected"] {
            let request: [String: Any] = ["channel": "ifakerx-hme", "protocol": 1, "requestId": stale(), "operation": operation]
            let response = NativeHmeBridge(store: store).response(to: request, sourceProfile: "default")
            require(Set(response.keys) == ["ok", "protocol", "requestId", "reason"] && response["reason"] as? String == "site-rules-unavailable", "The bridge fails closed on " + text)
        }
        require(try Data(contentsOf: file) == Data(text.utf8), "Damaged rules are never overwritten")
    }
    try Data(document("[\"https://a.example.org\"]").utf8).write(to: file)
    require(try store.readSiteRules().excludedOrigins == ["https://a.example.org"], "The fixture format itself is valid")
}

func exercisePins() throws {
    let (_, store) = try makeStore("pins")
    let (preferences, catalog, rules) = try store.readSelectionWithRules()
    func read(_ siteRules: String) throws { _ = try store.readSelectionWithRules(catalogRevision: catalog.revision, preferencesRevision: preferences.revision, siteRulesRevision: siteRules) }
    try read(rules.revision)
    let changed = try store.addExcludedOrigin("https://bank.example.org", expectedRevision: rules.revision)
    rejects("settings-changed", "Old rules pin") { try read(rules.revision) }
    try read(changed.revision)
    let pair = try store.readPreferencesWithRules()
    require(pair.0 == preferences && pair.1 == changed, "Preferences are read together with the rules")
}

@MainActor
func exerciseModel() throws {
    let (directory, store) = try makeStore("model")
    let model = HmeSettingsModel(store: store, supported: true, worker: .immediate())
    require(model.canEditSiteRules && model.excludedOrigins.isEmpty && model.siteRulesErrorCode == nil, "Site rules are editable while HME is OFF")
    require(!model.canAddMoreAddresses, "OFF blocks adding addresses")
    model.setEnabled(true)
    require(model.addAndSelect("a@icloud.com") && model.addAndSelect("b@icloud.com") && model.entries.count == 2, "The model keeps several addresses")
    model.select(model.entries[0].id)
    require(model.selectedAddress == "a@icloud.com", "The model switches the default")
    let external = try store.addAndSelect("c@icloud.com")
    model.remove(model.entries[1].id)
    require(model.catalogErrorCode == "settings-changed" && model.catalogMessageKey == "hme-catalog-changed", "A stale removal is reported")
    require(try store.readCatalog() == external && model.entries == external.entries, "A stale removal deletes nothing and refreshes the list")
    model.remove(model.entries[1].id)
    require(model.entries.map(\.address) == ["a@icloud.com", "c@icloud.com"] && model.catalogErrorCode == nil, "The refreshed list can be edited")
    for index in 2 ..< 16 { require(model.canAddMoreAddresses && model.addAndSelect("user\(index)@icloud.com"), "Adding below the limit") }
    require(model.canAddAddress && model.isFull && !model.canAddMoreAddresses, "The limit only blocks adding")
    require(!model.addAndSelect("extra@icloud.com") && model.catalogMessageKey == "hme-alias-limit" && model.entries.count == 16, "The limit is reported")

    require(!model.addExcludedOrigin("http://bad.example.org") && model.siteRulesInputErrorCode == "invalid-origin", "A bad URL is an input error")
    require(model.canEditSiteRules && model.siteRulesErrorCode == nil, "An input error keeps the list editable")
    model.clearSiteRulesInputError()
    require(model.siteRulesInputErrorCode == nil, "Input errors can be cleared")
    require(model.addExcludedOrigin("https://bank.example.org/login") && model.excludedOrigins == ["https://bank.example.org"], "The model stores the origin")
    require(!model.addExcludedOrigin("https://BANK.example.org") && model.siteRulesInputErrorCode == "duplicate-origin", "A duplicate is an input error")
    require(HmeSettingsModel(store: store, supported: true, worker: .immediate()).excludedOrigins == ["https://bank.example.org"], "Rules persist")
    let outside = try store.addExcludedOrigin("https://shop.example.org", expectedRevision: store.readSiteRules().revision)
    require(!model.removeExcludedOrigin("https://bank.example.org") && model.siteRulesErrorCode == "settings-changed", "A stale rule removal is refused")
    require(try store.readSiteRules() == outside && model.excludedOrigins == outside.excludedOrigins && model.canEditSiteRules, "The refreshed rules stay editable")
    require(model.removeExcludedOrigin("https://bank.example.org") && model.siteRulesErrorCode == nil, "The next removal succeeds")

    try Data("{".utf8).write(to: directory.appendingPathComponent("hme-site-rules.v1.json"))
    model.reload()
    require(model.siteRulesErrorCode == "site-rules-unavailable" && !model.canEditSiteRules && model.excludedOrigins.isEmpty, "Damaged rules are not editable")
    require(!model.addExcludedOrigin("https://new.example.org"), "Damaged rules are not overwritten")
    require(model.canAddAddress && model.catalogErrorCode == nil, "Damaged rules leave addresses manageable")
    let unsupported = HmeSettingsModel(store: store, supported: false, worker: .immediate())
    require(!unsupported.canEditSiteRules && unsupported.siteRulesErrorCode == nil && !unsupported.addExcludedOrigin("https://new.example.org"), "An old OS cannot edit rules")
}

/// A failed change whose follow-up read also fails must not leave stale addresses or an editable revision.
@MainActor
func exerciseModelFailedRecovery() throws {
    let (directory, store) = try makeStore("recovery")
    let model = HmeSettingsModel(store: store, supported: true, worker: .immediate())
    model.setEnabled(true)
    require(model.addAndSelect("a@icloud.com") && model.selectedId != nil && model.canAddAddress, "The fixture has a selected address")
    let file = directory.appendingPathComponent("hme-catalog.v1.json")
    let saved = try Data(contentsOf: file)
    let id = model.entries[0].id
    let changes: [(String, () -> Void)] = [
        ("select", { model.select(id) }),
        ("remove", { model.remove(id) }),
        ("add", { require(!model.addAndSelect("b@icloud.com"), "Adding to a damaged catalog fails") }),
    ]
    for (name, change) in changes {
        try saved.write(to: file)
        model.reload()
        require(model.entries.count == 1 && model.selectedId == id && model.canAddAddress, "Recovered before " + name)
        try Data("{".utf8).write(to: file)
        change()
        require(model.enabled && model.canEdit, "Only the catalog is unreadable after " + name)
        require(model.entries.isEmpty && model.selectedId == nil && !model.canAddAddress, "No stale catalog after " + name)
        require(model.catalogErrorCode == "catalog-unavailable", "The read failure is reported after " + name)
    }
}

/// Fails the write of one document and records the order of the others.
final class SelectiveWriteIO: HmeFileIO {
    let failing: String?
    private(set) var written: [String] = []
    init(failing: String? = nil) { self.failing = failing }
    func read(_ url: URL) throws -> Data? { try HmeSystemIO().read(url) }
    func write(_ data: Data, to url: URL) throws {
        if url.lastPathComponent == failing { throw HmeError("journal-unavailable") }
        try HmeSystemIO().write(data, to: url)
        written.append(url.lastPathComponent)
    }
}

let resetOrder = ["hme-settings.v1.json", "hme-catalog.v1.json", "hme-site-rules.v1.json"]

func makeUsedStore(_ name: String) throws -> (URL, NativeHmeStore) {
    let (directory, store) = try makeStore(name)
    _ = try store.setEnabled(true, expectedRevision: store.readPreferences().revision)
    _ = try store.addAndSelect("a@icloud.com")
    _ = try store.addAndSelect("b@icloud.com")
    _ = try store.addExcludedOrigin("https://bank.example.org", expectedRevision: store.readSiteRules().revision)
    return (directory, store)
}

func exerciseReset() throws {
    let (directory, store) = try makeUsedStore("reset")
    let before = try store.readSelectionWithRules()
    let recording = SelectiveWriteIO()
    let (preferences, catalog, rules) = try NativeHmeStore(directory: directory, io: recording).reset()
    require(!preferences.enabled && catalog.entries.isEmpty && catalog.selectedId == nil && rules.excludedOrigins.isEmpty, "Reset clears the switch, the addresses and the sites")
    require(recording.written == resetOrder, "Disclosure stops first and the exclusions go last")
    let after = try store.readSelectionWithRules()
    require(after.0 == preferences && after.1 == catalog && after.2 == rules, "The reset documents are stored and valid")
    require(before.0.revision != after.0.revision && before.1.revision != after.1.revision && before.2.revision != after.2.revision, "Reset cancels every pinned revision")
    for file in try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil) {
        let text = try String(data: Data(contentsOf: file), encoding: .utf8) ?? ""
        require(!text.contains("icloud.com") && !text.contains("bank.example.org"), "No address or site survives in " + file.lastPathComponent)
    }
    for file in resetOrder { try Data("{".utf8).write(to: directory.appendingPathComponent(file)) }
    _ = try store.reset()
    require(try store.readSelectionWithRules().1.entries.isEmpty, "Reset recovers damaged documents")
    rejects("catalog-unavailable", "Reset without a container") { _ = try NativeHmeStore(directory: nil).reset() }

    for (index, code) in ["settings-unavailable", "catalog-unavailable", "site-rules-unavailable"].enumerated() {
        let (directory, store) = try makeUsedStore("reset-fault-\(index)")
        rejects(code, "Failed reset write") { _ = try NativeHmeStore(directory: directory, io: SelectiveWriteIO(failing: resetOrder[index])).reset() }
        let left = try store.readSelectionWithRules()
        require(left.0.enabled == (index == 0) && left.1.entries.isEmpty == (index == 2) && left.2.excludedOrigins.count == 1, "A failed reset never leaves HME on without its exclusions")
        for name in ["catalog", "settings", "site-rules"] {
            let descriptor = open(directory.appendingPathComponent("hme-" + name + ".lock").path, O_RDWR)
            require(descriptor >= 0 && flock(descriptor, LOCK_EX | LOCK_NB) == 0, "A failed reset releases the " + name + " lock")
            close(descriptor)
        }
    }
}

@MainActor
func exerciseModelReset() throws {
    let (directory, store) = try makeUsedStore("model-reset")
    let model = HmeSettingsModel(store: store, supported: true, worker: .immediate())
    require(!model.addExcludedOrigin("invalid") && model.siteRulesInputErrorCode != nil && model.entries.count == 2, "The fixture has data and an input error")
    require(model.reset(), "Reset succeeds")
    require(!model.enabled && model.canEdit && model.entries.isEmpty && model.selectedAddress == nil && model.excludedOrigins.isEmpty && model.canEditSiteRules, "The model shows the cleared, editable state")
    require(model.errorCode == nil && model.catalogErrorCode == nil && model.siteRulesErrorCode == nil && model.siteRulesInputErrorCode == nil, "Reset clears every error")
    model.setEnabled(true)
    require(model.addAndSelect("new@icloud.com") && model.addExcludedOrigin("https://new.example.org") && model.enabled, "Everything can be set up again after a reset")
    for file in resetOrder { try Data("{".utf8).write(to: directory.appendingPathComponent(file)) }
    model.reload()
    require(model.errorCode != nil && model.catalogErrorCode != nil && model.siteRulesErrorCode != nil, "The fixture is damaged")
    require(model.reset() && model.canEdit && model.errorCode == nil && model.catalogErrorCode == nil && model.siteRulesErrorCode == nil, "Reset recovers damaged settings")
    let failing = try NativeHmeStore(directory: makeUsedStore("model-reset-fault").0, io: SelectiveWriteIO(failing: resetOrder[1]))
    let failed = HmeSettingsModel(store: failing, supported: true, worker: .immediate())
    require(!failed.reset() && failed.errorCode == "settings-unavailable", "A failed reset is reported")
    require(!failed.enabled && failed.entries.count == 2 && failed.excludedOrigins.count == 1, "A failed reset shows what is really stored")
    failed.reload()
    require(failed.resetFailed, "The failure outlives a reload")
    failed.dismissResetFailure()
    require(!failed.resetFailed, "The failure can be dismissed")
    require(HmeSettingsModel(store: store, supported: false, worker: .immediate()).reset(), "An old OS has nothing to reset, so the app reset goes ahead")
}

try exerciseReset()
try exerciseAliases()
try exerciseAliasLimit()
try exerciseRules()
try exerciseDamagedRules()
try exercisePins()
try MainActor.assumeIsolated { try exerciseModel(); try exerciseModelFailedRecovery(); try exerciseModelReset() }
print("Native HME site rule checks passed")
