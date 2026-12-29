#if IFAKERX_HME_PUBLIC || (DEBUG && IFAKERX_HME_EXPERIMENT)
import Foundation

/// Revisions a setup is pinned to. Both are captured together, so neither a catalog nor a settings change can be adopted alone.
struct HmeSetupRevision: Equatable {
    let catalog: String
    let preferences: String
}

/// State of the Apple setup sheet, kept free of UIKit so every transition can be unit tested.
struct HmeSetupState: Equatable {
    private(set) var candidate: String?
    /// Identifies the receiver field; a new value recreates it and asks for the keyboard again.
    private(set) var attempt = 0
    /// Revisions the setup is pinned to. They only move on an explicit or conflict restart.
    private(set) var expectedRevision: HmeSetupRevision?
    private(set) var confirming = false
    /// Whether confirmation was asked for the current candidate. Unlike `confirming`, it survives the alert closing; losing availability clears both.
    private var requested = false

    init(revision: HmeSetupRevision?) { expectedRevision = revision }

    func canUse(canAdd: Bool) -> Bool { canAdd && candidate != nil && expectedRevision != nil }

    /// A different address voids the confirmation asked for the previous one.
    mutating func receive(_ address: String) {
        guard address != candidate else { return }
        candidate = address
        confirming = false
        requested = false
    }

    mutating func requestUse(canAdd: Bool) {
        guard canUse(canAdd: canAdd) else { return }
        confirming = true
        requested = true
    }

    mutating func dismissConfirmation() { confirming = false }

    mutating func availabilityChanged(canAdd: Bool) {
        guard !canAdd else { return }
        confirming = false
        requested = false
    }

    mutating func restart(revision: HmeSetupRevision?) {
        candidate = nil
        confirming = false
        requested = false
        expectedRevision = revision
        attempt += 1
    }

    /// Closes the confirmation and returns what to save. SwiftUI may already have dismissed the alert by then.
    mutating func beginSave() -> (address: String, revision: HmeSetupRevision)? {
        confirming = false
        guard requested, let candidate, let expectedRevision else { return nil }
        requested = false
        return (candidate, expectedRevision)
    }

    mutating func finishSave(saved: Bool, canAdd: Bool, revision: HmeSetupRevision?) {
        if saved { return }
        if canAdd { restart(revision: revision) } else { candidate = nil }
    }
}
#endif
