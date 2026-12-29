import Foundation

/// KeyboardAliasPresenter against the real writer and reader: a tap inserts what is shown, or nothing.
func runPresenterChecks() {
    do {
        let (directory, writer) = seeded(["first@icloud.com", "second@icloud.com"])
        var alias = KeyboardAliasPresenter { reader(directory) }
        require(alias.displayed == nil && alias.addressToInsert() == nil, "Nothing is insertable before the first refresh")
        alias.refresh()
        require(alias.displayed?.address == "second@icloud.com", "Refresh shows the selected alias")
        for _ in 0 ..< 3 {
            require(alias.addressToInsert() == "second@icloud.com", "Repeated taps insert the displayed alias")
            require(!alias.invalidateIfStale() && alias.displayed != nil, "An unchanged alias stays insertable")
        }

        // selection changes between display and tap
        let first = try! writer.readCatalog().entries.first { $0.address == "first@icloud.com" }!
        _ = try! writer.select(first.id)
        require(alias.displayed?.address == "second@icloud.com", "The change is not visible yet")
        require(alias.addressToInsert() == nil, "A changed alias must not insert the old or the new address")
        require(alias.displayed == nil, "A refused tap disables the email control")
        require(alias.addressToInsert() == nil, "A second tap must not pick up the undisplayed new alias")
        alias.refresh()
        require(alias.displayed?.address == "first@icloud.com" && alias.addressToInsert() == "first@icloud.com", "Refresh shows and inserts the new alias")

        // the same change noticed without a tap is reported once
        _ = try! writer.addAndSelect("third@icloud.com")
        require(alias.invalidateIfStale() && alias.displayed == nil, "A stale alias is cleared")
        require(!alias.invalidateIfStale(), "Clearing is reported only once")
    }
    do {
        // the store fails once: first an unavailable container, then a lock held by the app
        let (directory, _) = seeded()
        var container: URL? = directory
        var alias = KeyboardAliasPresenter { ReadOnlyAliasStore(directory: container) }
        alias.refresh()
        container = nil
        require(alias.addressToInsert() == nil && alias.displayed == nil, "An unavailable container suppresses insertion")
        alias.refresh()
        require(alias.displayed == nil, "Still unavailable")
        container = directory
        require(alias.addressToInsert() == nil, "Recovery needs a refresh, so nothing undisplayed is inserted")
        alias.refresh()
        require(alias.addressToInsert() == "first.alias@icloud.com", "Refresh recovers from an unavailable container")

        let descriptor = open(directory.appendingPathComponent("hme-catalog.lock").path, O_RDWR | O_CLOEXEC)
        require(descriptor >= 0 && flock(descriptor, LOCK_EX | LOCK_NB) == 0, "Test lock")
        require(alias.addressToInsert() == nil && alias.displayed == nil, "A held lock suppresses insertion")
        close(descriptor)
        alias.refresh()
        require(alias.addressToInsert() == "first.alias@icloud.com", "Refresh recovers from a held lock")
    }
    do {
        let (directory, writer) = seeded()
        var alias = KeyboardAliasPresenter { reader(directory) }
        alias.refresh()
        let off = try! writer.setEnabled(false, expectedRevision: try! writer.readPreferences().revision)
        require(alias.addressToInsert() == nil && alias.displayed == nil, "Turning the setting off clears the alias on tap")
        alias.refresh()
        require(alias.displayed == nil, "A disabled alias is not shown")
        _ = try! writer.setEnabled(true, expectedRevision: off.revision)
        alias.refresh()
        require(alias.displayed != nil, "Turning it on again shows the alias")
        _ = try! writer.setEnabled(false, expectedRevision: try! writer.readPreferences().revision)
        alias.refresh()
        require(alias.displayed == nil, "Refresh alone clears a disabled alias")
    }
}
