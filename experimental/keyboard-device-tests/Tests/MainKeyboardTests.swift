import XCTest
import CryptoKit

final class MainKeyboardTests: XCTestCase {
    private enum Failure: String, Error {
        case missingControl, settingsUnavailable, unsafeProviderState, aliasUnavailable
        case mainKeyboardUnavailable, insertionFailed, dataInvalid, dirtyReceiver, fullAccess
    }
    private let main = XCUIApplication(bundleIdentifier: "jp.qleap.ifakerx")
    private let receiver = XCUIApplication(bundleIdentifier: "jp.qleap.ifakerx.NativeProbe.Receiver")
    private let probe = XCUIApplication(bundleIdentifier: "jp.qleap.ifakerx.NativeProbe")
    private let settings = XCUIApplication(bundleIdentifier: "com.apple.Preferences")

    override func setUpWithError() throws { continueAfterFailure = false }
    override func record(_ issue: XCTIssue) {
        print("main_keyboard_issue_line=" + String(issue.sourceCodeContext.location?.lineNumber ?? 0))
        super.record(XCTIssue(type: issue.type, compactDescription: "iFakerX keyboard verification failed"))
    }

    private func visibleControl(_ matches: XCUIElementQuery, _ identifier: String) throws -> XCUIElement {
        _ = matches.firstMatch.waitForExistence(timeout: 6)
        let visible = matches.allElementsBoundByIndex.filter { $0.isHittable }
        print("main_keyboard_diag_control_count=" + String(min(matches.count, 9)))
        print("main_keyboard_diag_control_visible_count=" + String(min(visible.count, 9)))
        let enclosing = visible.filter { candidate in visible.allSatisfy { candidate.frame.contains($0.frame) } }
        let frames = Set(enclosing.map { String(describing: $0.frame) })
        guard frames.count == 1, let selected = enclosing.first else {
            print("main_keyboard_control_failure=" + identifier)
            throw Failure.missingControl
        }
        return selected
    }

    private func element(_ app: XCUIApplication, _ identifier: String) throws -> XCUIElement {
        try visibleControl(app.descendants(matching: .any).matching(identifier: identifier), identifier)
    }

    private func button(_ app: XCUIApplication, _ identifier: String) throws -> XCUIElement {
        try visibleControl(app.buttons.matching(identifier: identifier), identifier)
    }

    private func field(_ identifier: String) throws -> XCUIElement {
        let matches = identifier == "receivedAddress" ? receiver.textViews.matching(identifier: identifier) : receiver.textFields.matching(identifier: identifier)
        guard matches.count == 1 else { throw Failure.missingControl }
        return matches.firstMatch
    }

    private func empty(_ field: XCUIElement) -> Bool {
        guard let value = field.value as? String else { return true }
        return value.isEmpty || value == field.placeholderValue
    }

    private func digest(_ value: String) -> Data { Data(SHA256.hash(data: Data(value.utf8))) }

    private func providerSnapshot() throws -> [String] {
        probe.activate()
        let open = probe.buttons["openAutoFillSettings"]
        if !open.isHittable { probe.scrollViews.firstMatch.swipeUp() }
        try button(probe, "openAutoFillSettings").tap()
        guard settings.wait(for: .runningForeground, timeout: 10) else { throw Failure.settingsUnavailable }
        let one = settings.switches.matching(NSPredicate(format: "label CONTAINS[c] '1Password'"))
        guard one.firstMatch.waitForExistence(timeout: 10), one.count == 1,
              one.firstMatch.value as? String == "1" else { throw Failure.unsafeProviderState }
        print("main_keyboard_onePassword_enabled=true")
        return settings.switches.allElementsBoundByIndex.map { $0.label + "\u{0}" + (($0.value as? String) ?? "unknown") }.sorted()
    }

    private func openMainSettings() throws {
        main.activate()
        let tab = main.buttons.matching(NSPredicate(format: "identifier == 'tab-settings' OR label IN %@", ["Settings", "設定"]))
        _ = tab.firstMatch.waitForExistence(timeout: 8)
        print("main_keyboard_diag_settings_tab_count=" + String(min(tab.count, 9)))
        print("main_keyboard_diag_guide_next_count=" + String(min(main.buttons.matching(identifier: "guide-next").count, 9)))
        let visible = tab.allElementsBoundByIndex.filter { $0.isHittable }
        print("main_keyboard_diag_settings_visible_count=" + String(min(visible.count, 9)))
        let identified = visible.filter { $0.identifier == "tab-settings" }
        let candidates = identified.isEmpty ? visible : identified
        let frames = Set(candidates.map { String(describing: $0.frame) })
        print("main_keyboard_diag_settings_frame_count=" + String(min(frames.count, 9)))
        guard frames.count == 1, let selected = candidates.first else {
            print("main_keyboard_control_failure=tab-settings")
            throw Failure.missingControl
        }
        selected.tap()
    }

    private func selectedAliasDigest() throws -> Data {
        try openMainSettings()
        try element(main, "hme-settings-link").tap()
        let enabled = main.switches.matching(identifier: "hme-enabled")
        guard enabled.firstMatch.waitForExistence(timeout: 5), enabled.count == 1,
              enabled.firstMatch.value as? String == "1" else { throw Failure.aliasUnavailable }
        let address = try element(main, "hme-selected-address")
        guard address.label.hasSuffix("@icloud.com") else { throw Failure.aliasUnavailable }
        print("main_keyboard_selected_alias_present=true")
        return digest(address.label)
    }

    private func enableMainKeyboard() throws {
        try openMainSettings()
        try element(main, "keyboard-settings-link").tap()
        try button(main, "keyboard-open-settings").tap()
        guard settings.wait(for: .runningForeground, timeout: 10) else { throw Failure.settingsUnavailable }
        print("main_keyboard_settings_foreground=true")
        let rows = settings.staticTexts.matching(NSPredicate(format: "label IN %@", ["Keyboards", "Keyboard", "キーボード"]))
        try visibleControl(rows, "system-keyboards-row").tap()
        print("main_keyboard_settings_keyboard_row_found=true")
        let own = settings.switches.matching(NSPredicate(format: "label == 'iFakerX'"))
        _ = own.firstMatch.waitForExistence(timeout: 6)
        print("main_keyboard_diag_own_switch_count=" + String(min(own.count, 9)))
        print("main_keyboard_diag_own_switch_off=" + String(own.firstMatch.value as? String == "0" ? 1 : 0))
        print("main_keyboard_diag_own_switch_on=" + String(own.firstMatch.value as? String == "1" ? 1 : 0))
        print("main_keyboard_diag_own_switch_hittable=" + String(own.firstMatch.isHittable ? 1 : 0))
        print("main_keyboard_diag_own_switch_enabled=" + String(own.firstMatch.isEnabled ? 1 : 0))
        guard own.firstMatch.waitForExistence(timeout: 6), own.count == 1,
              ["0", "1"].contains(own.firstMatch.value as? String ?? "unknown") else { throw Failure.settingsUnavailable }
        guard own.firstMatch.isHittable, own.firstMatch.isEnabled else { throw Failure.settingsUnavailable }
        if own.firstMatch.value as? String == "0" { own.firstMatch.tap() }
        print("main_keyboard_diag_keyboard_alert_count=" + String(min(settings.alerts.count, 9)))
        if settings.alerts.count == 1 {
            let alert = settings.alerts.firstMatch
            let text = ([alert.label] + alert.staticTexts.allElementsBoundByIndex.map(\.label)).joined(separator: " ").lowercased()
            guard !text.contains("full access"), !text.contains("フルアクセス") else { throw Failure.fullAccess }
            guard text.contains("ifakerx"), text.contains("keyboard") || text.contains("キーボード") else { throw Failure.settingsUnavailable }
            let allow = alert.buttons.matching(NSPredicate(format: "label IN %@", ["Allow", "許可", "Enable", "有効にする"]))
            guard allow.count == 1, allow.firstMatch.isHittable else { throw Failure.settingsUnavailable }
            allow.firstMatch.tap()
            print("main_keyboard_keyboard_confirmation_accepted=true")
        }
        let isOn = NSPredicate(format: "value == '1'")
        guard XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: isOn, object: own.firstMatch)], timeout: 5) == .completed,
              settings.alerts.count == 0 else { throw Failure.settingsUnavailable }
        let full = settings.switches.matching(NSPredicate(format: "label IN %@", ["Allow Full Access", "フルアクセスを許可"]))
        guard full.count == 0 || (full.count == 1 && full.firstMatch.value as? String == "0") else { throw Failure.fullAccess }
        print("main_keyboard_own_switch_enabled=true")
    }

    private func selectMainKeyboard() throws {
        for _ in 0..<14 {
            if receiver.buttons["ifakerxKeyboardInsertName"].waitForExistence(timeout: 1) {
                guard receiver.staticTexts["ifakerxKeyboardStatus"].exists else { throw Failure.mainKeyboardUnavailable }
                guard (receiver.staticTexts["ifakerxKeyboardStatus"].value as? String)?.hasPrefix("fullAccess=false;") == true else { throw Failure.fullAccess }
                print("main_keyboard_enabled_without_full_access=true")
                print("main_keyboard_unique_identity=true")
                return
            }
            let ownNext = receiver.buttons["probeNextKeyboard"]
            if ownNext.exists, ownNext.isHittable { ownNext.tap(); continue }
            let next = receiver.buttons.matching(NSPredicate(format: "label IN %@", ["Next keyboard", "Next Keyboard", "次のキーボード"]))
            guard next.count == 1, next.firstMatch.isHittable else { throw Failure.mainKeyboardUnavailable }
            next.firstMatch.tap()
        }
        throw Failure.mainKeyboardUnavailable
    }

    private func clearReceiver() -> Bool {
        receiver.activate()
        if receiver.buttons["dismissReceivingKeyboard"].isHittable { receiver.buttons["dismissReceivingKeyboard"].tap() }
        if receiver.buttons["clearReceivedFields"].isHittable { receiver.buttons["clearReceivedFields"].tap() }
        return ["receivedName", "receivedAddress", "receivedEmail"].allSatisfy { (try? field($0)).map(empty) == true }
    }

    func testMainKeyboardDelivery() throws {
        do { try verifyDelivery() }
        catch let failure as Failure { print("main_keyboard_failure=" + failure.rawValue); throw failure }
    }

    private func verifyDelivery() throws {
        let before = try providerSnapshot()
        let alias = try selectedAliasDigest()
        try enableMainKeyboard()
        receiver.terminate()
        receiver.launch()
        guard receiver.wait(for: .runningForeground, timeout: 10) else { throw Failure.missingControl }
        defer { print("main_keyboard_fields_cleared=" + String(clearReceiver())) }
        guard try ["receivedName", "receivedAddress", "receivedEmail"].allSatisfy({ empty(try field($0)) }) else { throw Failure.dirtyReceiver }
        for (kind, identifier) in [("Name", "receivedName"), ("Address", "receivedAddress"), ("Email", "receivedEmail")] {
            let input = try field(identifier)
            input.tap()
            try selectMainKeyboard()
            let row = try button(receiver, "ifakerxKeyboardInsert" + kind)
            guard row.isEnabled, let expected = row.value as? String, !expected.isEmpty else { throw Failure.missingControl }
            if kind == "Email" {
                guard digest(expected) == alias else { throw Failure.aliasUnavailable }
                print("main_keyboard_alias_matches_app=true")
            }
            let hash = digest(expected)
            row.tap()
            let arrived = NSPredicate { _, _ in (input.value as? String).map { self.digest($0) == hash } == true }
            let exact = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: arrived, object: nil)], timeout: 4) == .completed
            print("main_keyboard_" + kind.lowercased() + "_exact=" + String(exact))
            guard exact else { throw Failure.insertionFailed }
        }
        try button(receiver, "dismissReceivingKeyboard").tap()
        try button(receiver, "validateReceivedValues").tap()
        for (identifier, expected) in [("nameStatus", "Name belongs to source: true"), ("addressStatus", "Postal code and town match source: true")] {
            guard try element(receiver, identifier).label == expected else { throw Failure.dataInvalid }
        }
        print("main_keyboard_source_membership=true")
        let after = try providerSnapshot()
        guard before == after else { throw Failure.unsafeProviderState }
        print("main_keyboard_provider_settings_preserved=true")
    }
}
