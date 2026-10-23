import XCTest

final class TimelineDeliveryTests: XCTestCase {
    private enum Failure: String, Error {
        case settings, control, request, telemetryGate, delivery, cleanup
    }
    private let receiver = XCUIApplication(bundleIdentifier: "jp.qleap.ifakerx.NativeProbe.Receiver")
    private let probe = XCUIApplication(bundleIdentifier: "jp.qleap.ifakerx.NativeProbe")
    private let settings = XCUIApplication(bundleIdentifier: "com.apple.Preferences")
    private var phase = "start"

    private var scopes: [XCUIApplication] {
        [receiver, XCUIApplication(bundleIdentifier: "com.apple.springboard"),
         XCUIApplication(bundleIdentifier: "com.apple.AuthenticationServicesAgent"),
         XCUIApplication(bundleIdentifier: "com.apple.AuthenticationServicesUI"),
         XCUIApplication(bundleIdentifier: "com.apple.SafariViewService")]
    }

    override func record(_ issue: XCTIssue) {
        print("timeline_issue_phase=" + phase)
        print("timeline_issue_line=" + String(issue.sourceCodeContext.location?.lineNumber ?? 0))
        super.record(XCTIssue(type: issue.type, compactDescription: "AutoFill timeline trial failed",
                              detailedDescription: nil, sourceCodeContext: issue.sourceCodeContext,
                              associatedError: nil, attachments: []))
    }

    private func selected(_ query: XCUIElementQuery, wait: TimeInterval = 3) throws -> XCUIElement {
        _ = query.firstMatch.waitForExistence(timeout: wait)
        let matches = query.allElementsBoundByIndex.filter { $0.isHittable && $0.isEnabled }
        guard let element = matches.first, matches.allSatisfy({ $0.frame == element.frame }) else { throw Failure.control }
        return element
    }

    private func provider() -> XCUIApplication? {
        for (index, app) in scopes.enumerated() {
            phase = "providerState" + String(index)
            let state = app.state
            guard state == .runningForeground || state == .runningBackground else { continue }
            phase = "providerQuery" + String(index)
            if app.staticTexts.matching(identifier: "minimalProviderMode").count == 1 { return app }
        }
        return nil
    }

    private func providers() throws -> [String] {
        phase = "settings"
        probe.activate()
        if !probe.buttons["openAutoFillSettings"].isHittable { probe.scrollViews.firstMatch.swipeUp() }
        try selected(probe.buttons.matching(identifier: "openAutoFillSettings")).tap()
        guard settings.wait(for: .runningForeground, timeout: 8) else { throw Failure.settings }
        let one = settings.switches.matching(NSPredicate(format: "label CONTAINS[c] '1Password'"))
        guard one.firstMatch.waitForExistence(timeout: 8), one.count == 1, one.firstMatch.value as? String == "1" else {
            throw Failure.settings
        }
        print("timeline_onePassword_enabled=true")
        return settings.switches.allElementsBoundByIndex.map { $0.label + "\u{0}" + (($0.value as? String) ?? "unknown") }.sorted()
    }

    private func menu(_ labels: [String]) throws -> XCUIElement {
        for app in [receiver, XCUIApplication(bundleIdentifier: "com.apple.springboard")] where app.state != .notRunning {
            for label in labels {
                let query = app.descendants(matching: .any).matching(NSPredicate(format:
                    "(elementType == %d OR elementType == %d) AND label == %@",
                    XCUIElement.ElementType.button.rawValue, XCUIElement.ElementType.menuItem.rawValue, label))
                if let control = try? selected(query) { return control }
            }
        }
        throw Failure.control
    }

    private func openProvider() throws -> XCUIApplication {
        phase = "nameQuery"
        let field = try selected(receiver.textFields.matching(identifier: "receivedName"))
        phase = "nameTap"
        field.tap()
        phase = "nameLongPress"
        field.press(forDuration: 1.1)
        phase = "autoFillMenu"
        try menu(["AutoFill", "自動入力"]).tap()
        if provider() == nil {
            phase = "passwordsMenu"
            try menu(["Passwords", "パスワード"]).tap()
        }
        if provider() == nil {
            phase = "ownProviderMenu"
            try menu(["iFakerX AutoFill Probe"]).tap()
        }
        let deadline = Date().addingTimeInterval(8)
        while provider() == nil && Date() < deadline { Thread.sleep(forTimeInterval: 0.1) }
        guard let source = provider(), source.staticTexts["minimalProviderMode"].label == "text" else { throw Failure.request }
        print("timeline_text_request=true")
        return source
    }

    private func waitForGate(_ name: String, timeout: TimeInterval) -> Bool {
        guard let nonce = ProcessInfo.processInfo.environment["IFAKERX_TIMELINE_RUN"], UUID(uuidString: nonce) != nil,
              let directory = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else { return false }
        let path = directory.appendingPathComponent("ifakerx-timeline-" + nonce + "." + name)
        let deadline = Date().addingTimeInterval(timeout)
        repeat {
            if let content = try? String(contentsOf: path, encoding: .utf8), content == nonce { return true }
            Thread.sleep(forTimeInterval: 0.1)
        } while Date() < deadline
        return false
    }

    private func empty(_ field: XCUIElement) -> Bool {
        guard let value = field.value as? String else { return false }
        return value.isEmpty || value == field.placeholderValue
    }

    func testLiteralText() throws {
        continueAfterFailure = false
        let before = try providers()
        var failure: Error?
        var selectedValue = false
        do {
            phase = "receiver"
            receiver.terminate()
            receiver.launch()
            guard receiver.wait(for: .runningForeground, timeout: 8), empty(receiver.textFields["receivedName"]) else { throw Failure.control }
            let source = try openProvider()
            phase = "gateReady"
            print("timeline_phase=gateReady")
            guard waitForGate("go", timeout: 30) else { throw Failure.telemetryGate }
            print("timeline_telemetry_gate=true")
            phase = "selectValue"
            selectedValue = true
            try selected(source.buttons.matching(identifier: "minimalInsertText")).tap()
            print("timeline_action_dispatched=true")
            phase = "observe"
            let condition = NSPredicate { _, _ in
                self.provider() == nil && self.receiver.buttons["clearReceivedFields"].isHittable
            }
            let uncovered = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: condition, object: nil)], timeout: 10) == .completed
            let exact = receiver.textFields["receivedName"].value as? String == "ABC123"
            let others = empty(receiver.textFields["receivedEmail"]) && empty(receiver.textViews["receivedAddress"])
            Thread.sleep(forTimeInterval: 0.3)
            let stable = receiver.textFields["receivedName"].value as? String == "ABC123"
            print("timeline_receiver_uncovered=" + String(uncovered))
            print("timeline_text_exact=" + String(exact))
            print("timeline_text_stable=" + String(stable))
            print("timeline_others_empty=" + String(others))
            guard uncovered, exact, stable, others else { throw Failure.delivery }
        } catch {
            failure = error
            print("timeline_failure=" + ((error as? Failure)?.rawValue ?? "framework"))
        }
        if selectedValue {
            phase = "beforeCleanup"
            print("timeline_phase=beforeCleanup")
            let captured = waitForGate("captured", timeout: 25)
            print("timeline_evidence_captured=" + String(captured))
            if !captured, failure == nil { failure = Failure.telemetryGate }
        }
        phase = "cleanup"
        receiver.terminate()
        receiver.launch()
        let clean = receiver.wait(for: .runningForeground, timeout: 8)
            && empty(receiver.textFields["receivedName"]) && empty(receiver.textFields["receivedEmail"])
            && empty(receiver.textViews["receivedAddress"])
        print("timeline_fields_cleared=" + String(clean))
        let after = try? providers()
        let preserved = after == before
        print("timeline_provider_settings_preserved=" + String(preserved))
        if !clean || !preserved { failure = failure ?? Failure.cleanup }
        if let failure { throw failure }
    }
}
