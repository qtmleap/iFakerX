/// Decides which alias the keyboard shows and whether a tap may still insert it.
/// The store is resolved on every access, so a container that is unavailable once can recover later.
struct KeyboardAliasPresenter {
    private let store: () -> ReadOnlyAliasStore
    private(set) var displayed: AliasSelection?

    init(store: @escaping () -> ReadOnlyAliasStore) {
        self.store = store
    }

    /// Shows the current selection, or nothing when it is disabled, absent or unreadable.
    mutating func refresh() {
        displayed = store().readSelection()
    }

    /// Returns the displayed address only while it is still the selected one; otherwise clears it.
    mutating func addressToInsert() -> String? {
        guard let shown = displayed else { return nil }
        let address = store().confirmedAddress(for: shown)
        if address == nil { displayed = nil }
        return address
    }

    /// Clears a displayed alias that no longer matches the store. True only when this call cleared it.
    mutating func invalidateIfStale() -> Bool {
        displayed != nil && addressToInsert() == nil
    }
}
