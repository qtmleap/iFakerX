import XCTest

final class MinimalAutoFillTests: XCTestCase {
    private enum Failure: String, Error {
        case control, providerSettings, requestKind, delivery, cancellation, cleanup
    }
    private let receiver = XCUIApplication(bundleIdentifier: "jp.qleap.ifakerx.NativeProbe.Receiver")
    private let probe = XCUIApplication(bundleIdentifier: "jp.qleap.ifakerx.NativeProbe")
    private let settings = XCUIApplication(bundleIdentifier: "com.apple.Preferences")
    private var phase = "setup"
    private var baselineProviders: [String]?
    private var ownsReceiver = false

    private var scopes: [XCUIApplication] {
        [receiver, XCUIApplication(bundleIdentifier: "com.apple.springboard"),
         XCUIApplication(bundleIdentifier: "com.apple.AuthenticationServicesAgent"),
         XCUIApplication(bundleIdentifier: "com.apple.AuthenticationServicesUI"),
         XCUIApplication(bundleIdentifier: "com.apple.SafariViewService")]
    }

    override func setUpWithError() throws { continueAfterFailure = false }

    override func tearDownWithError() throws {
        if ownsReceiver {
            phase = "cleanup"
            let clean = clearReceiver()
            print("minimal_fields_cleared=" + String(clean))
            XCTAssertTrue(clean)
        }
        if let baselineProviders {
            let after = try? providerSettings()
            let preserved = after == baselineProviders
            print("minimal_provider_settings_preserved=" + String(preserved))
            XCTAssertTrue(preserved)
        }
        try super.tearDownWithError()
    }

    override func record(_ issue: XCTIssue) {
        print("minimal_issue_line=" + String(issue.sourceCodeContext.location?.lineNumber ?? 0))
        print("minimal_issue_phase=" + phase)
        let description = issue.compactDescription.lowercased()
        let categories = [("snapshot", "snapshot"), ("multiple matching", "ambiguous"),
                          ("not running", "notRunning"), ("timed out", "timeout"),
                          ("failed to", "frameworkFailure")]
        print("minimal_issue_category=" + (categories.first { description.contains($0.0) }?.1 ?? "unknown"))
        if let error = issue.associatedError {
            print("minimal_issue_error_code=" + String((error as NSError).code))
        }
        super.record(XCTIssue(type: issue.type, compactDescription: "Minimal AutoFill verification failed",
                              detailedDescription: nil, sourceCodeContext: issue.sourceCodeContext,
                              associatedError: nil, attachments: []))
    }

    private func control(_ query: XCUIElementQuery, wait: TimeInterval = 5) throws -> XCUIElement {
        _ = query.firstMatch.waitForExistence(timeout: wait)
        let visible = query.allElementsBoundByIndex.filter { $0.isHittable && $0.isEnabled }
        let enclosing = visible.filter { candidate in visible.allSatisfy { candidate.frame.contains($0.frame) } }
        guard Set(enclosing.map { String(describing: $0.frame) }).count == 1,
              let selected = enclosing.first else { throw Failure.control }
        return selected
    }

    private func providerScope() -> XCUIApplication? {
        for app in scopes where app.state == .runningForeground || app.state == .runningBackground {
            if app.staticTexts.matching(identifier: "minimalProviderMode").count == 1 { return app }
        }
        return nil
    }

    private func providerSettings() throws -> [String] {
        phase = "providerSettings"
        probe.activate()
        let button = probe.buttons["openAutoFillSettings"]
        if !button.isHittable { probe.scrollViews.firstMatch.swipeUp() }
        try control(probe.buttons.matching(identifier: "openAutoFillSettings")).tap()
        guard settings.wait(for: .runningForeground, timeout: 8) else { throw Failure.providerSettings }
        let one = settings.switches.matching(NSPredicate(format: "label CONTAINS[c] '1Password'"))
        guard one.firstMatch.waitForExistence(timeout: 8), one.count == 1,
              one.firstMatch.value as? String == "1" else { throw Failure.providerSettings }
        print("minimal_onePassword_enabled=true")
        return settings.switches.allElementsBoundByIndex.map { $0.label + "\u{0}" + (($0.value as? String) ?? "unknown") }.sorted()
    }

    private func empty(_ field: XCUIElement) -> Bool {
        guard let value = field.value as? String else { return false }
        return value.isEmpty || value == field.placeholderValue
    }

    private func menu(_ titles: [String]) throws -> XCUIElement {
        let deadline = Date().addingTimeInterval(5)
        repeat {
            for app in [receiver, XCUIApplication(bundleIdentifier: "com.apple.springboard")] where app.state != .notRunning {
                for title in titles {
                    let query = app.descendants(matching: .any).matching(NSPredicate(format: "(elementType == %d OR elementType == %d) AND label == %@", XCUIElement.ElementType.button.rawValue, XCUIElement.ElementType.menuItem.rawValue, title))
                    if let selected = try? control(query) { return selected }
                }
            }
        } while Date() < deadline
        throw Failure.control
    }

    private func openProvider(_ field: XCUIElement) throws -> XCUIApplication {
        phase = "openProvider"
        field.tap()
        field.press(forDuration: 1.1)
        try menu(["AutoFill", "自動入力"]).tap()
        if providerScope() == nil { try menu(["Passwords", "パスワード"]).tap() }
        if providerScope() == nil {
            for app in [receiver, XCUIApplication(bundleIdentifier: "com.apple.springboard")] where app.state != .notRunning {
                guard app.searchFields.count == 0 else { throw Failure.control }
                let own = app.buttons.matching(NSPredicate(format: "label == 'iFakerX AutoFill Probe'"))
                if let selected = try? control(own) { selected.tap(); break }
            }
        }
        let deadline = Date().addingTimeInterval(8)
        while providerScope() == nil && Date() < deadline { Thread.sleep(forTimeInterval: 0.1) }
        guard let provider = providerScope() else { throw Failure.control }
        let textMode = NSPredicate(format: "label == 'text'")
        guard XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: textMode, object: provider.staticTexts["minimalProviderMode"])], timeout: 5) == .completed else { throw Failure.requestKind }
        print("minimal_text_request=true")
        return provider
    }

    private func clearReceiver() -> Bool {
        phase = "cleanup"
        receiver.terminate()
        receiver.launch()
        guard receiver.wait(for: .runningForeground, timeout: 8) else { return false }
        if receiver.buttons["dismissReceivingKeyboard"].isHittable { receiver.buttons["dismissReceivingKeyboard"].tap() }
        if receiver.buttons["clearReceivedFields"].isHittable { receiver.buttons["clearReceivedFields"].tap() }
        print("minimal_cleanup_receiver_relaunched=true")
        return ["receivedName", "receivedEmail"].allSatisfy { receiver.textFields.matching(identifier: $0).count == 1 && empty(receiver.textFields[$0]) }
            && receiver.textViews.matching(identifier: "receivedAddress").count == 1 && empty(receiver.textViews["receivedAddress"])
    }

    private func trial(cancel: Bool) throws {
        let before = try providerSettings()
        baselineProviders = before
        do {
            phase = "receiverSetup"
            ownsReceiver = true
            receiver.terminate()
            receiver.launch()
            guard receiver.wait(for: .runningForeground, timeout: 8) else { throw Failure.control }
            let names = receiver.textFields.matching(identifier: "receivedName")
            guard names.count == 1, empty(names.firstMatch) else { throw Failure.control }
            let name = names.firstMatch
            let provider = try openProvider(name)
            phase = "terminalAction"
            try control(provider.buttons.matching(identifier: cancel ? "minimalCancel" : "minimalInsertText")).tap()
            print("minimal_action_dispatched=true")
            phase = "waitUncovered"
            let dismissed = NSPredicate { _, _ in self.receiver.buttons["clearReceivedFields"].isHittable && self.providerScope() == nil }
            let uncovered = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: dismissed, object: nil)], timeout: 10) == .completed
            phase = "readFields"
            let exact = name.value as? String == "ABC123"
            let othersEmpty = empty(receiver.textFields["receivedEmail"]) && empty(receiver.textViews["receivedAddress"])
            Thread.sleep(forTimeInterval: 0.3)
            let stable = name.value as? String == "ABC123" && empty(receiver.textFields["receivedEmail"]) && empty(receiver.textViews["receivedAddress"])
            print("minimal_receiver_uncovered=" + String(uncovered))
            print("minimal_text_exact=" + String(exact))
            print("minimal_text_stable=" + String(stable))
            print("minimal_others_empty=" + String(othersEmpty))
            print("minimal_receiver_empty=" + String(empty(name)))
            if cancel {
                phase = "inspectParent"
                let exited = providerScope() == nil
                print("minimal_provider_dismissed=" + String(exited))
                var responsivePicker = false
                if exited, !uncovered {
                    for app in scopes where app.state == .runningForeground || app.state == .runningBackground {
                        let parentCancel = app.buttons.matching(NSPredicate(format: "label IN %@", ["Cancel", "キャンセル", "Close", "閉じる"]))
                        if let close = try? control(parentCancel, wait: 0) {
                            close.tap()
                            let restored = NSPredicate { _, _ in self.receiver.buttons["clearReceivedFields"].isHittable }
                            responsivePicker = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: restored, object: nil)], timeout: 5) == .completed
                            print("minimal_parent_cancel_returned=" + String(responsivePicker))
                            if responsivePicker { break }
                        }
                        let own = app.buttons.matching(NSPredicate(format: "label == 'iFakerX AutoFill Probe'"))
                        if let source = try? control(own, wait: 0) {
                            source.tap()
                            let deadline = Date().addingTimeInterval(5)
                            while providerScope() == nil && Date() < deadline { Thread.sleep(forTimeInterval: 0.1) }
                            responsivePicker = providerScope() != nil
                            if responsivePicker { break }
                        }
                    }
                }
                print("minimal_enclosing_picker_responsive=" + String(responsivePicker))
                print("minimal_cancellation_returned=" + String(exited && (uncovered || responsivePicker)))
                guard exited, uncovered || responsivePicker, empty(name), othersEmpty else { throw Failure.cancellation }
            } else {
                guard uncovered, exact, stable, othersEmpty else { throw Failure.delivery }
            }
        } catch {
            if let failure = error as? Failure { print("minimal_failure=" + failure.rawValue) }
        }
        let clean = clearReceiver()
        print("minimal_fields_cleared=" + String(clean))
        if clean { ownsReceiver = false }
        let after = try? providerSettings()
        print("minimal_provider_settings_preserved=" + String(after == before))
        baselineProviders = nil
    }

    func testLiteralText() throws { try trial(cancel: false) }
    func testCancellation() throws { try trial(cancel: true) }
    func testSettingsOnly() throws {
        let before = try providerSettings()
        let after = try providerSettings()
        print("minimal_provider_settings_preserved=" + String(before == after))
        XCTAssertTrue(before == after)
    }
    func testPrepareManual() throws {
        _ = try providerSettings()
        receiver.terminate()
        receiver.launch()
        guard receiver.wait(for: .runningForeground, timeout: 8) else { throw Failure.control }
        let name = receiver.textFields["receivedName"]
        guard empty(name) else { throw Failure.control }
        _ = try openProvider(name)
        print("minimal_manual_ready=true")
    }
}
