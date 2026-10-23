import XCTest

final class PasswordRequestTests: XCTestCase {
    private enum Failure: String, Error {
        case control, providerSettings, accessoryMissing, sourceMissing, unexpectedUI
        case modeMissing, modeText, delivery, cleanup
    }
    private enum Classification: String {
        case none, routingInconclusive, deliveryFailure, providerSettingsFailure, cleanupFailure
    }
    private enum Route {
        case accessory, contextMenu
    }
    private enum Phase: String {
        case setup, route, provider, delivery, cleanup
    }

    private let springboardID = "com.apple.springboard"
    private let modeID = "minimalProviderMode"
    private let providerName = "iFakerX AutoFill Probe"
    private let receiver = XCUIApplication(bundleIdentifier: "jp.qleap.ifakerx.NativeProbe.Receiver")
    private let probe = XCUIApplication(bundleIdentifier: "jp.qleap.ifakerx.NativeProbe")
    private let settings = XCUIApplication(bundleIdentifier: "com.apple.Preferences")
    private var classification = Classification.none
    private var phase = Phase.setup
    private var baselineProviders: [String]?
    private var ownsReceiver = false

    override func setUpWithError() throws { continueAfterFailure = false }

    override func tearDownWithError() throws {
        phase = .cleanup
        if ownsReceiver {
            let clean = cleanUp()
            print("password_fields_cleared=" + String(clean))
            XCTAssertTrue(clean)
        }
        if let baselineProviders {
            let after = try? providerSettings()
            let preserved = after == baselineProviders
            print("password_provider_settings_preserved=" + String(preserved))
            XCTAssertTrue(preserved)
        }
        try super.tearDownWithError()
    }

    override func record(_ issue: XCTIssue) {
        print("password_issue_phase=" + phase.rawValue)
        print("password_issue_class=" + classification.rawValue)
        super.record(XCTIssue(type: issue.type, compactDescription: "Password control " + phase.rawValue + " " + classification.rawValue))
    }

    private func scopes() -> [XCUIApplication] {
        [receiver, XCUIApplication(bundleIdentifier: springboardID), XCUIApplication(bundleIdentifier: "com.apple.SafariViewService")]
            .filter { $0.state == .runningForeground || $0.state == .runningBackground }
    }

    private func control(_ query: XCUIElementQuery) throws -> XCUIElement {
        _ = query.firstMatch.waitForExistence(timeout: 5)
        let visible = query.allElementsBoundByIndex.filter { $0.isHittable && $0.isEnabled }
        let enclosing = visible.filter { candidate in visible.allSatisfy { candidate.frame.contains($0.frame) } }
        guard Set(enclosing.map { [$0.frame.minX, $0.frame.minY, $0.frame.width, $0.frame.height] }).count == 1,
              let selected = enclosing.first else { throw Failure.control }
        return selected
    }

    private func poll(_ timeout: TimeInterval, _ condition: () -> Bool) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        repeat {
            if condition() { return true }
            Thread.sleep(forTimeInterval: 0.1)
        } while Date() < deadline
        return condition()
    }

    private func isEmpty(_ field: XCUIElement) -> Bool {
        guard let value = field.value as? String else { return false }
        return value.isEmpty || value == field.placeholderValue
    }

    private func providerSettings() throws -> [String] {
        probe.activate()
        let button = probe.buttons["openAutoFillSettings"]
        if !button.isHittable { probe.scrollViews.firstMatch.swipeUp() }
        try control(probe.buttons.matching(identifier: "openAutoFillSettings")).tap()
        guard settings.wait(for: .runningForeground, timeout: 8) else { throw Failure.providerSettings }
        let one = settings.switches.matching(NSPredicate(format: "label CONTAINS[c] '1Password'"))
        guard one.firstMatch.waitForExistence(timeout: 8), one.count == 1,
              one.firstMatch.value as? String == "1" else { throw Failure.providerSettings }
        print("password_onePassword_enabled=true")
        return settings.switches.allElementsBoundByIndex.map { $0.label + "\u{0}" + (($0.value as? String) ?? "unknown") }.sorted()
    }

    private func fields() -> (password: XCUIElement, username: XCUIElement, clear: XCUIElement, status: XCUIElement)? {
        let password = receiver.secureTextFields.matching(identifier: "syntheticPassword")
        let username = receiver.textFields.matching(identifier: "syntheticUsername")
        let clear = receiver.buttons.matching(identifier: "clearSyntheticFields")
        let status = receiver.staticTexts.matching(identifier: "syntheticCredentialStatus")
        guard password.count == 1, username.count == 1, clear.count == 1, status.count == 1 else { return nil }
        return (password.firstMatch, username.firstMatch, clear.firstMatch, status.firstMatch)
    }

    private func exactStatus() -> Bool {
        guard let present = fields() else { return false }
        return present.status.label == "Synthetic credential exact: true"
    }

    private func openOwnScreen() throws -> (password: XCUIElement, username: XCUIElement, clear: XCUIElement, status: XCUIElement) {
        receiver.terminate()
        receiver.launch()
        guard receiver.wait(for: .runningForeground, timeout: 8) else { throw Failure.control }
        try control(receiver.buttons.matching(identifier: "openPasswordReceiver")).tap()
        guard poll(8, { self.fields() != nil }), let present = fields() else { throw Failure.control }
        guard isEmpty(present.password), isEmpty(present.username), !exactStatus() else { throw Failure.control }
        print("password_own_screen=true")
        print("password_fields_empty=true")
        return present
    }

    private func tapAccessory() throws {
        let titles = ["AutoFill", "Passwords", "AutoFill Passwords", "自動入力", "パスワード", "パスワードを自動入力"]
        let predicate = NSPredicate(format: "label IN %@", titles)
        let queries = [receiver.keyboards.firstMatch.buttons.matching(predicate), receiver.toolbars.buttons.matching(predicate)]
        guard poll(5, { queries.contains { $0.allElementsBoundByIndex.contains { $0.isHittable && $0.isEnabled } } }) else { throw Failure.accessoryMissing }
        for query in queries {
            if let selected = try? control(query) {
                selected.tap()
                print("password_accessory_tapped=true")
                return
            }
        }
        throw Failure.accessoryMissing
    }

    private func tapContextMenuEntry() throws {
        func tapMenu(_ titles: [String]) throws {
            let predicate = NSPredicate(format: "label IN %@", titles)
            let deadline = Date().addingTimeInterval(5)
            repeat {
                for app in scopes() {
                    if unexpectedUI(app) { throw Failure.unexpectedUI }
                    let queries = [app.menuItems.matching(predicate), app.menus.buttons.matching(predicate),
                                   app.popovers.buttons.matching(predicate)]
                    for query in queries {
                        if query.allElementsBoundByIndex.contains(where: { $0.isHittable && $0.isEnabled }),
                           let selected = try? control(query) {
                            selected.tap()
                            return
                        }
                    }
                }
                Thread.sleep(forTimeInterval: 0.1)
            } while Date() < deadline
            throw Failure.accessoryMissing
        }
        try tapMenu(["AutoFill", "自動入力"])
        print("password_context_autofill_tapped=true")
        let directSource = poll(2) { self.providerScope() != nil || self.scopes().contains {
            self.ownSource($0).allElementsBoundByIndex.contains { $0.isHittable && $0.isEnabled }
        } }
        if directSource {
            print("password_context_direct_source=true")
        } else {
            try tapMenu(["Passwords", "パスワード"])
            print("password_context_passwords_tapped=true")
        }
        print("password_context_menu_tapped=true")
    }

    private func providerScope() -> XCUIApplication? {
        scopes().first { $0.staticTexts.matching(identifier: modeID).count == 1 }
    }

    private func unexpectedUI(_ app: XCUIApplication) -> Bool {
        let markers = ["Sign In", "Log In", "Passcode", "Face ID", "Touch ID", "ログイン", "パスコード"]
        let predicate = NSCompoundPredicate(orPredicateWithSubpredicates: markers.map {
            NSPredicate(format: "label CONTAINS[c] %@", $0)
        })
        return app.searchFields.count > 0 || app.staticTexts.matching(predicate).count > 0
    }

    private func ownSource(_ app: XCUIApplication) -> XCUIElementQuery {
        app.descendants(matching: .any).matching(NSPredicate(
            format: "(elementType == %d OR elementType == %d OR elementType == %d) AND label == %@",
            XCUIElement.ElementType.button.rawValue, XCUIElement.ElementType.menuItem.rawValue,
            XCUIElement.ElementType.cell.rawValue, providerName))
    }

    private func selectOwnSource() throws {
        if providerScope() != nil { return }
        guard poll(5, { self.providerScope() != nil || self.scopes().contains { !self.ownSource($0).allElementsBoundByIndex.isEmpty } }) else { throw Failure.sourceMissing }
        if providerScope() != nil { return }
        for app in scopes() {
            if unexpectedUI(app) { throw Failure.unexpectedUI }
            if let selected = try? control(ownSource(app)) {
                selected.tap()
                print("password_source_selected=true")
                return
            }
        }
        throw Failure.sourceMissing
    }

    private func awaitPasswordMode() throws -> XCUIApplication {
        var observed = ""
        guard poll(8, {
            guard let scope = self.providerScope() else { return false }
            observed = scope.staticTexts[modeID].label
            switch observed {
            case "password": return true
            case "text": return true
            default: return false
            }
        }), let provider = providerScope() else { throw Failure.modeMissing }
        switch observed {
        case "password":
            print("password_mode_password=true")
            return provider
        case "text":
            print("password_mode_text=true")
            throw Failure.modeText
        default:
            throw Failure.modeMissing
        }
    }

    private func classify(_ failure: Failure) -> Classification {
        switch failure {
        case .accessoryMissing, .sourceMissing, .unexpectedUI, .modeMissing, .modeText: return .routingInconclusive
        case .delivery: return .deliveryFailure
        case .providerSettings: return .providerSettingsFailure
        case .control, .cleanup: return .cleanupFailure
        }
    }

    private func cleanUp() -> Bool {
        receiver.terminate()
        receiver.launch()
        guard receiver.wait(for: .runningForeground, timeout: 8) else { return false }
        if let open = try? control(receiver.buttons.matching(identifier: "openPasswordReceiver")) { open.tap() }
        guard poll(8, { self.fields() != nil }), let present = fields() else { return false }
        if present.clear.isHittable { present.clear.tap() }
        print("password_cleanup_receiver_relaunched=true")
        return isEmpty(present.password) && isEmpty(present.username)
    }

    func testPasswordAccessory() throws {
        try runTrial(.accessory)
    }

    func testPasswordContextMenu() throws {
        try runTrial(.contextMenu)
    }

    private func runTrial(_ route: Route) throws {
        let before = try providerSettings()
        baselineProviders = before
        do {
            phase = .setup
            ownsReceiver = true
            let present = try openOwnScreen()
            phase = .route
            switch route {
            case .accessory:
                present.password.tap()
                try tapAccessory()
            case .contextMenu:
                present.password.press(forDuration: 1.1)
                try tapContextMenuEntry()
            }
            try selectOwnSource()
            phase = .provider
            let provider = try awaitPasswordMode()
            try control(provider.buttons.matching(identifier: "minimalInsertCredential")).tap()
            print("password_credential_dispatched=true")
            phase = .delivery
            let settled = poll(10) { present.clear.isHittable && self.providerScope() == nil }
            let first = settled && exactStatus()
            Thread.sleep(forTimeInterval: 0.3)
            let second = settled && exactStatus()
            print("password_provider_gone=" + String(settled))
            print("password_status_first=" + String(first))
            print("password_status_second=" + String(second))
            guard settled, first, second else { throw Failure.delivery }
            print("password_delivery_exact=true")
        } catch {
            let code = (error as? Failure) ?? Failure.control
            classification = classify(code)
            print("password_failure=" + code.rawValue)
            print("password_classification=" + classification.rawValue)
        }
        phase = .cleanup
        let clean = cleanUp()
        print("password_fields_cleared=" + String(clean))
        if clean { ownsReceiver = false }
        let after = try? providerSettings()
        let preserved = after == before
        print("password_provider_settings_preserved=" + String(preserved))
        baselineProviders = nil
    }
}
