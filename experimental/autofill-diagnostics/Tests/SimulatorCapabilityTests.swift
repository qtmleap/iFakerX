#if targetEnvironment(simulator)
import XCTest

final class SimulatorCapabilityTests: XCTestCase {
    private enum Stop: Error {
        case environmentInconclusive, routingUnvalidated
    }

    private let receiver = XCUIApplication(bundleIdentifier: "jp.qleap.ifakerx.NativeProbe.Receiver")
    private let host = XCUIApplication(bundleIdentifier: "jp.qleap.ifakerx.NativeProbe")
    private let settings = XCUIApplication(bundleIdentifier: "com.apple.Preferences")
    private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    private let providerName = "iFakerX AutoFill Probe"
    private var classification = "setup"

    private var scopes: [XCUIApplication] {
        [receiver, springboard,
         XCUIApplication(bundleIdentifier: "com.apple.AuthenticationServicesAgent"),
         XCUIApplication(bundleIdentifier: "com.apple.AuthenticationServicesUI"),
         XCUIApplication(bundleIdentifier: "com.apple.SafariViewService")]
    }

    override func setUpWithError() throws { continueAfterFailure = false }

    override func tearDownWithError() throws {
        receiver.terminate()
        try super.tearDownWithError()
    }

    override func record(_ issue: XCTIssue) {
        emit("framework_issue", true)
        super.record(XCTIssue(type: issue.type, compactDescription: "Simulator capability check failed",
                              detailedDescription: nil, sourceCodeContext: issue.sourceCodeContext,
                              associatedError: nil, attachments: []))
    }

    private func emit(_ key: String, _ value: Bool) {
        print("simcap_" + key + "=" + String(value))
    }

    private func finish(_ phase: String) {
        classification = phase
        print("simcap_phase=" + phase)
    }

    private func control(_ query: XCUIElementQuery, wait: TimeInterval = 5) throws -> XCUIElement {
        _ = query.firstMatch.waitForExistence(timeout: wait)
        let visible = query.allElementsBoundByIndex.filter { $0.isHittable && $0.isEnabled }
        let enclosing = visible.filter { candidate in visible.allSatisfy { candidate.frame.contains($0.frame) } }
        guard Set(enclosing.map { String(describing: $0.frame) }).count == 1,
              let selected = enclosing.first else { throw Stop.environmentInconclusive }
        return selected
    }

    private func isEmpty(_ element: XCUIElement) -> Bool {
        guard let text = element.value as? String else { return false }
        return text.isEmpty || text == element.placeholderValue
    }

    private func text(_ element: XCUIElement) -> String? { element.value as? String }

    private func othersEmpty() -> Bool {
        receiver.textFields.matching(identifier: "receivedEmail").count == 1
            && receiver.textViews.matching(identifier: "receivedAddress").count == 1
            && isEmpty(receiver.textFields["receivedEmail"])
            && isEmpty(receiver.textViews["receivedAddress"])
    }

    private func twoSamples(_ expected: String?) -> (exact: Bool, others: Bool) {
        let name = receiver.textFields["receivedName"]
        var exact = true
        var others = true
        for index in 0..<2 {
            if index > 0 { Thread.sleep(forTimeInterval: 0.25) }
            let current = text(name)
            exact = exact && (expected.map { current == $0 } ?? isEmpty(name))
            others = others && othersEmpty()
        }
        return (exact, others)
    }

    private func relaunchReceiver() throws {
        receiver.terminate()
        receiver.launch()
        guard receiver.wait(for: .runningForeground, timeout: 8) else { throw Stop.environmentInconclusive }
    }

    private func typingPhase() throws {
        classification = "typing"
        try relaunchReceiver()
        let names = receiver.textFields.matching(identifier: "receivedName")
        guard names.count == 1, isEmpty(names.firstMatch), othersEmpty() else { throw Stop.environmentInconclusive }
        let name = names.firstMatch
        name.tap()
        name.typeText("ABC123")
        let deadline = Date().addingTimeInterval(3)
        while text(name) != "ABC123" && Date() < deadline { Thread.sleep(forTimeInterval: 0.1) }
        let typed = text(name) == "ABC123"
        emit("type_control", typed)
        guard typed else { throw Stop.environmentInconclusive }
        let samples = twoSamples("ABC123")
        emit("typing_exact", samples.exact)
        emit("typing_stable", samples.exact && samples.others)
        emit("typing_others_empty", samples.others)
        if receiver.buttons["dismissReceivingKeyboard"].isHittable { receiver.buttons["dismissReceivingKeyboard"].tap() }
        if !receiver.buttons["clearReceivedFields"].isHittable { receiver.scrollViews.firstMatch.swipeUp() }
        try control(receiver.buttons.matching(identifier: "clearReceivedFields")).tap()
        let cleared = twoSamples(nil)
        emit("baseline_empty", cleared.exact && cleared.others)
        guard samples.exact, samples.others, cleared.exact, cleared.others else { throw Stop.environmentInconclusive }
    }

    private func switchMatch() -> XCUIElementQuery {
        settings.switches.matching(NSPredicate(format: "label == %@", providerName))
    }

    private func openSettings() throws {
        host.terminate()
        host.launch()
        guard host.wait(for: .runningForeground, timeout: 8) else { throw Stop.environmentInconclusive }
        if !host.buttons["openAutoFillSettings"].isHittable { host.scrollViews.firstMatch.swipeUp() }
        try control(host.buttons.matching(identifier: "openAutoFillSettings")).tap()
        guard settings.wait(for: .runningForeground, timeout: 8) else { throw Stop.environmentInconclusive }
    }

    private func settingsPhase() throws {
        classification = "settings"
        try openSettings()
        var listed = switchMatch().firstMatch.waitForExistence(timeout: 6) && switchMatch().count == 1
        if !listed {
            host.activate()
            if !host.buttons["enableProvider"].isHittable { host.scrollViews.firstMatch.swipeUp() }
            try control(host.buttons.matching(identifier: "enableProvider")).tap()
            try openSettings()
            listed = switchMatch().firstMatch.waitForExistence(timeout: 6) && switchMatch().count == 1
        }
        emit("provider_listed", listed)
        guard listed else { throw Stop.environmentInconclusive }
        if switchMatch().firstMatch.value as? String != "1" {
            try control(switchMatch()).tap()
            for title in ["Allow", "Turn On", "許可", "オンにする"] {
                let confirm = settings.buttons.matching(NSPredicate(format: "label == %@", title))
                if let button = try? control(confirm, wait: 2) { button.tap(); break }
            }
        }
        let deadline = Date().addingTimeInterval(5)
        while switchMatch().firstMatch.value as? String != "1" && Date() < deadline { Thread.sleep(forTimeInterval: 0.1) }
        let enabled = switchMatch().count == 1 && switchMatch().firstMatch.value as? String == "1"
        emit("enabled", enabled)
        guard enabled else { throw Stop.environmentInconclusive }
    }

    private func providerScope() -> XCUIApplication? {
        for app in scopes where app.state == .runningForeground || app.state == .runningBackground {
            if app.staticTexts.matching(identifier: "minimalProviderMode").count == 1 { return app }
        }
        return nil
    }

    private func menu(_ titles: [String]) throws -> XCUIElement {
        let deadline = Date().addingTimeInterval(5)
        repeat {
            for app in [receiver, springboard] where app.state != .notRunning {
                for title in titles {
                    let query = app.descendants(matching: .any).matching(NSPredicate(format: "(elementType == %d OR elementType == %d) AND label == %@", XCUIElement.ElementType.button.rawValue, XCUIElement.ElementType.menuItem.rawValue, title))
                    if let selected = try? control(query, wait: 0.5) { return selected }
                }
            }
        } while Date() < deadline
        throw Stop.routingUnvalidated
    }

    private func routingPhase() throws -> XCUIApplication {
        classification = "routing"
        receiver.activate()
        guard receiver.wait(for: .runningForeground, timeout: 8) else { throw Stop.environmentInconclusive }
        let name = receiver.textFields["receivedName"]
        guard name.waitForExistence(timeout: 5), isEmpty(name) else { throw Stop.environmentInconclusive }
        name.tap()
        name.press(forDuration: 1.1)
        try menu(["AutoFill", "自動入力"]).tap()
        let presentationDeadline = Date().addingTimeInterval(2)
        while providerScope() == nil && Date() < presentationDeadline { Thread.sleep(forTimeInterval: 0.1) }
        if providerScope() == nil { try menu(["Passwords", "パスワード"]).tap() }
        if providerScope() == nil {
            var chosen = false
            for app in [receiver, springboard] where app.state != .notRunning && !chosen {
                guard app.searchFields.count == 0 else { throw Stop.routingUnvalidated }
                let own = app.buttons.matching(NSPredicate(format: "label == %@", providerName))
                if let selected = try? control(own, wait: 2) { selected.tap(); chosen = true }
            }
            guard chosen else { throw Stop.routingUnvalidated }
        }
        let deadline = Date().addingTimeInterval(8)
        while providerScope() == nil && Date() < deadline { Thread.sleep(forTimeInterval: 0.1) }
        guard let provider = providerScope() else { throw Stop.routingUnvalidated }
        let mode = NSPredicate(format: "label == 'text'")
        let isText = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: mode, object: provider.staticTexts["minimalProviderMode"])], timeout: 5) == .completed
        emit("text_request", isText)
        guard isText else { throw Stop.routingUnvalidated }
        return provider
    }

    private func insertPhase(_ provider: XCUIApplication) throws {
        classification = "insert"
        try control(provider.buttons.matching(identifier: "minimalInsertText")).tap()
        emit("action_dispatched", true)
        let dismissed = NSPredicate { _, _ in self.receiver.buttons["clearReceivedFields"].isHittable && self.providerScope() == nil }
        let uncovered = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: dismissed, object: nil)], timeout: 10) == .completed
        emit("receiver_uncovered", uncovered)
        let samples = twoSamples("ABC123")
        emit("text_exact", samples.exact)
        emit("text_stable", samples.exact && samples.others)
        emit("others_empty", samples.others)
        finish(uncovered && samples.exact && samples.others ? "capable" : "insertNegative")
    }

    func testCapability() throws {
        do {
            try typingPhase()
            try settingsPhase()
            let provider = try routingPhase()
            try insertPhase(provider)
        } catch let stop as Stop {
            finish(stop == .routingUnvalidated ? "routingUnvalidated" : "environmentInconclusive")
        } catch {
            finish("environmentInconclusive")
        }
    }
}
#endif
