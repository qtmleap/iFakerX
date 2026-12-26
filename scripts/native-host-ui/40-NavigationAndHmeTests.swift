import XCTest
import UIKit

extension NativeHostFlowTests {
    func testNativeNavigationAndSafariHandoff() {
        continueAfterFailure = false
        defer { app.terminate() }
        launch("ja", guide: true)
        XCTAssertTrue(app.buttons["guide-next"].waitForExistence(timeout: 20))
        XCTAssertFalse(app.buttons["guide-close"].exists, "First launch must not offer a close button")
        app.swipeDown()
        XCTAssertTrue(app.buttons["guide-next"].isHittable, "First launch must not dismiss by swiping")
        capture("initial-guide-no-close")
        app.buttons["guide-next"].tap()
        tapGuideBack()
        XCTAssertEqual(app.buttons["guide-next"].label, "はじめる")
        app.buttons["guide-next"].tap()
        assertGuideSafariHandoff()
        app.buttons["guide-next"].tap()
        XCTAssertFalse(app.buttons["guide-review-scope"].exists)
        XCTAssertTrue(app.buttons["guide-next"].isHittable)
        XCTAssertFalse(app.buttons["guide-close"].exists)
        app.buttons["guide-next"].tap()
        assertGuideDismissed()
        XCTAssertTrue(app.staticTexts["extension-status"].waitForExistence(timeout: 10))
        launch("ja", guide: nil)
        XCTAssertTrue(app.staticTexts["extension-status"].waitForExistence(timeout: 10), "Completion must persist without a launch override")
        XCTAssertFalse(app.buttons["guide-next"].exists)
        tapTab("tab-settings", fallback: "設定")
        app.buttons["使い方"].tap()
        XCTAssertTrue(app.buttons["guide-close"].waitForExistence(timeout: 5))
        app.buttons["guide-next"].tap()
        assertGuideSafariHandoff()
        app.buttons["guide-next"].tap()
        XCTAssertFalse(app.buttons["guide-review-scope"].exists)
        app.buttons["guide-close"].tap()
        assertGuideDismissed()
        XCTAssertTrue(settingsRow("about-link").waitForExistence(timeout: 5), "Closing a replay must preserve the selected tab")
        tapTab("tab-home", fallback: "ホーム")
        openGuideFromSettings("ja")
        XCTAssertTrue(app.buttons["guide-close"].waitForExistence(timeout: 5))
        capture("replay-guide-sheet")
        let header = app.navigationBars.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        header.press(forDuration: 0.1, thenDragTo: app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.95)))
        assertGuideDismissed()
        XCTAssertTrue(app.buttons["show-guide"].waitForExistence(timeout: 5), "Replay must dismiss by swiping")
        XCTAssertFalse(app.buttons["guide-next"].exists)
        launch("ja", guide: nil)
        XCTAssertTrue(app.staticTexts["extension-status"].waitForExistence(timeout: 10), "Dismissing replay must retain completion")
    }

    #if IFAKERX_HME_PUBLIC || (DEBUG && IFAKERX_HME_EXPERIMENT)
    func testHmeSettingPersistsAndIsLocalized() {
        continueAfterFailure = false
        defer { app.terminate(); XCUIDevice.shared.orientation = .portrait }
        restoreHmeSettingOnTeardown()
        launch("en")
        tapTab("tab-settings", fallback: "Settings")
        revealSidebarIfNeeded()
        XCTAssertFalse(app.switches["hme-enabled"].exists)
        _ = visibleSettingsRow("hme-settings-link")
        XCTAssertTrue(app.staticTexts["Hide My Email"].isHittable)
        openSettingsDestination("hme-settings-link")
        let setting = app.switches["hme-enabled"].firstMatch
        XCTAssertTrue(setting.waitForExistence(timeout: 10))
        XCTAssertTrue(setting.label.contains("Use Hide My Email"))
        XCTAssertEqual(setting.value as? String, "0")
        capture("hme-setting-en-portrait-off")
        setSwitch("hme-enabled", on: true)
        launch("en")
        tapTab("tab-settings", fallback: "Settings")
        revealSidebarIfNeeded()
        openSettingsDestination("hme-settings-link")
        XCTAssertTrue(setting.waitForExistence(timeout: 10))
        XCTAssertEqual(setting.value as? String, "1")
        setSwitch("hme-enabled", on: false)
        launch("ja")
        tapTab("tab-settings", fallback: "設定")
        revealSidebarIfNeeded()
        _ = visibleSettingsRow("hme-settings-link")
        XCTAssertTrue(app.staticTexts["匿名メール"].isHittable)
        openSettingsDestination("hme-settings-link")
        XCTAssertTrue(setting.waitForExistence(timeout: 10))
        XCTAssertTrue(setting.label.contains("匿名メールアドレスを利用する"))
        XCTAssertEqual(setting.value as? String, "0")
        capture("hme-setting-ja-portrait-off")
        if isPad {
            rotateSettings(.landscapeLeft)
            revealSidebarIfNeeded()
            XCTAssertTrue(setting.isHittable)
            capture("hme-setting-ja-landscape-off")
        }
    }

    func testHmeAppleSetupWarnsRetriesAndConfirms() {
        continueAfterFailure = false
        defer { app.terminate() }
        let address = "ui-\(UUID().uuidString.prefix(8).lowercased())@icloud.com"
        let selected = app.staticTexts["hme-selected-address"]
        let candidate = app.staticTexts["hme-candidate-address"]
        let use = app.buttons["hme-use"]
        restoreHmeSettingOnTeardown()
        // Saved addresses would otherwise pile up to the limit on a reused simulator.
        removeHmeEntriesOnTeardown(["hme-alias-delete-\(address)"])
        openHmeSettings("en")
        setSwitch("hme-enabled", on: true)
        openHmeSetup()
        XCTAssertTrue(app.staticTexts["hme-avoid-personal-email"].exists)
        XCTAssertFalse(app.staticTexts["hme-catalog-error"].exists)
        XCTAssertFalse(use.isEnabled, "Nothing can be used before an address is received")
        capture("hme-setup-waiting")
        scrollSetup(to: app.buttons["hme-retry"])
        app.buttons["hme-retry"].tap()
        XCTAssertFalse(use.isEnabled)
        enterHmeCandidate(address)
        XCTAssertEqual(candidate.label, address)
        XCTAssertTrue(app.descendants(matching: .any)["hme-candidate-warning"].firstMatch.exists)
        XCTAssertTrue(use.isEnabled)
        capture("hme-setup-candidate")
        scrollSetup(to: app.buttons["hme-choose-again"])
        app.buttons["hme-choose-again"].tap()
        XCTAssertTrue(app.textFields["hme-apple-receiver"].waitForExistence(timeout: 5))
        XCTAssertFalse(candidate.exists)
        XCTAssertFalse(use.isEnabled, "Choosing again must discard the candidate")
        enterHmeCandidate(address)
        use.tap()
        let alert = app.alerts["Use this address for sign-ups?"]
        XCTAssertTrue(alert.waitForExistence(timeout: 5))
        XCTAssertTrue(alert.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", address)).firstMatch.exists)
        capture("hme-setup-confirm")
        alert.buttons["Cancel"].tap()
        XCTAssertTrue(alert.waitForNonExistence(timeout: 5))
        XCTAssertEqual(candidate.label, address, "Cancelling the alert must keep the candidate for review")
        app.buttons["hme-cancel"].tap()
        XCTAssertTrue(app.buttons["hme-cancel"].waitForNonExistence(timeout: 5))
        XCTAssertFalse(selected.exists && selected.label == address, "Cancelling must not save the address")
        openHmeSetup()
        XCTAssertFalse(candidate.exists, "A reopened sheet must start without a candidate")
        enterHmeCandidate(address)
        use.tap()
        XCTAssertTrue(alert.waitForExistence(timeout: 5))
        hmeConfirmButton(in: alert).tap()
        XCTAssertTrue(app.buttons["hme-cancel"].waitForNonExistence(timeout: 5), "Saving must close the sheet")
        XCTAssertTrue(selected.waitForExistence(timeout: 5))
        XCTAssertEqual(selected.label, address)
        openHmeSettings("en")
        XCTAssertTrue(selected.waitForExistence(timeout: 5))
        XCTAssertEqual(selected.label, address, "The saved address must survive a relaunch")
        setSwitch("hme-enabled", on: false)
        XCTAssertFalse(app.buttons["hme-setup-address"].isEnabled)
    }

    func testHmeAppleSetupScrollsWithLargeText() {
        continueAfterFailure = false
        defer { app.terminate() }
        restoreHmeSettingOnTeardown()
        openHmeSettings("ja", largeText: true)
        setSwitch("hme-enabled", on: true)
        openHmeSetup()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
        for identifier in ["hme-cancel", "hme-use"] {
            XCTAssertTrue(app.navigationBars.buttons[identifier].exists, "\(identifier) must stay outside the scroll content")
        }
        scrollSetup(to: app.buttons["hme-retry"])
        XCTAssertTrue(app.buttons["hme-cancel"].isHittable, "Scrolling must not move the toolbar")
        XCTAssertFalse(app.buttons["hme-use"].isEnabled)
        capture("hme-setup-large-text")
        app.buttons["hme-cancel"].tap()
        XCTAssertTrue(app.buttons["hme-cancel"].waitForNonExistence(timeout: 5))
        setSwitch("hme-enabled", on: false)
    }

    /// Registered before the first change, so a test that fails midway cannot leave the feature on for the next one.
    func restoreHmeSettingOnTeardown() {
        addTeardownBlock { [self] in
            // A cleanup step that fails must be recorded without cutting off the rest of the cleanup.
            continueAfterFailure = true
            XCUIDevice.shared.orientation = .portrait
            XCTAssertTrue(turnHmeOff(), "HME cleanup could not confirm the feature is off; later tests may see it enabled")
            app.terminate()
        }
    }

    /// Guards instead of the asserting helpers, so cleanup adds one clear failure next to the original one.
    private func turnHmeOff() -> Bool {
        launch("en") // Relaunching discards any sheet, alert or keyboard the failed test left behind.
        let identified = app.buttons["tab-settings"].firstMatch
        let tab = identified.waitForExistence(timeout: 10) ? identified : app.tabBars.buttons["Settings"].firstMatch
        guard tab.waitForExistence(timeout: 5), tab.isHittable else { return false }
        tab.tap()
        revealSidebarIfNeeded()
        let row = settingsRow("hme-settings-link")
        guard row.waitForExistence(timeout: 5) else { return false }
        // An iPad scrolls the list in its sidebar; a swipe on the window only moves the detail pane.
        let sidebar = app.descendants(matching: .any).matching(identifier: "settings-sidebar").firstMatch
        for _ in 0..<6 where !row.isHittable {
            if !isPad { app.swipeUp() }
            else if !sidebar.isHittable { break }
            else if row.frame.midY < sidebar.frame.midY { sidebar.swipeDown() }
            else { sidebar.swipeUp() }
        }
        guard row.isHittable else { return false }
        row.tap()
        let setting = app.switches["hme-enabled"].firstMatch
        guard setting.waitForExistence(timeout: 10) else { return false }
        if setting.value as? String == "0" { return true }
        let nested = setting.switches.firstMatch
        let control = nested.exists ? nested : setting
        guard control.isEnabled, control.isHittable else { return false }
        control.tap()
        let off = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", "0"), object: setting)
        return XCTWaiter.wait(for: [off], timeout: 5) == .completed
    }

    func openHmeSettings(_ language: String, largeText: Bool = false) {
        launch(language, largeText: largeText)
        tapTab("tab-settings", fallback: language == "ja" ? "設定" : "Settings")
        openSettingsDestination("hme-settings-link")
        XCTAssertTrue(app.switches["hme-enabled"].firstMatch.waitForExistence(timeout: 10))
    }

    func openHmeSetup() {
        let setup = app.buttons["hme-setup-address"]
        XCTAssertTrue(setup.waitForExistence(timeout: 5))
        for _ in 0..<4 where !setup.isHittable { app.swipeUp() }
        XCTAssertTrue(setup.isEnabled)
        setup.tap()
        XCTAssertTrue(app.scrollViews["hme-setup-scroll"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.textFields["hme-apple-receiver"].waitForExistence(timeout: 5))
    }

    func scrollSetup(to element: XCUIElement) {
        let area = app.scrollViews["hme-setup-scroll"].frame
        let keyboard = app.keyboards.firstMatch
        let origin = app.coordinate(withNormalizedOffset: .zero)
        for _ in 0..<12 where !element.isHittable {
            // A drag that starts on the keyboard never reaches the sheet, and a long swipe can pass the element.
            let bottom = (keyboard.exists ? min(keyboard.frame.minY, area.maxY) : area.maxY) - 70
            let start = origin.withOffset(CGVector(dx: area.minX + 12, dy: bottom))
            start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -120)))
        }
        XCTAssertTrue(element.isHittable, "The setup content must scroll to \(element)")
    }

    /// Types into the receiver, standing in for the Apple suggestion that needs an iCloud+ account.
    func enterHmeCandidate(_ address: String) {
        let receiver = app.textFields["hme-apple-receiver"]
        XCTAssertTrue(receiver.waitForExistence(timeout: 5))
        let focused = expectation(for: NSPredicate(format: "hasKeyboardFocus == true"), evaluatedWith: receiver)
        wait(for: [focused], timeout: 10)
        receiver.typeText(address)
        XCTAssertTrue(app.staticTexts["hme-candidate-address"].waitForExistence(timeout: 5))
    }

    /// System alerts do not always forward SwiftUI identifiers.
    func hmeConfirmButton(in alert: XCUIElement) -> XCUIElement {
        let identified = alert.buttons["hme-confirm-use"].firstMatch
        return identified.exists ? identified : alert.buttons["Use this address"].firstMatch
    }
    #else
    func testStandardFlavorHasNoHmeSettings() {
        continueAfterFailure = false
        defer { app.terminate() }
        launch("en")
        tapTab("tab-settings", fallback: "Settings")
        _ = visibleSettingsRow("about-link")
        XCTAssertFalse(app.descendants(matching: .any)["hme-settings-link"].firstMatch.exists)
        XCTAssertFalse(app.staticTexts["Hide My Email"].exists)
        XCTAssertFalse(app.switches["hme-enabled"].exists)
    }
    #endif

    func tapGuideBack() {
        let bar = app.navigationBars.firstMatch
        let back = bar.buttons.allElementsBoundByIndex.first { $0.identifier != "guide-close" && $0.isHittable }
        XCTAssertNotNil(back, "The native navigation bar must expose Back")
        back?.tap()
    }

    func testGuideUsesSystemNavigation() {
        continueAfterFailure = false
        defer { app.terminate(); XCUIDevice.shared.orientation = .portrait }
        for language in ["ja", "en"] {
            launch(language, guide: true)
            XCTAssertTrue(app.buttons["guide-next"].waitForExistence(timeout: 15))
            if isPad { XCTAssertLessThanOrEqual(app.buttons["guide-next"].frame.width, 320) }
            XCTAssertFalse(app.buttons["guide-close"].exists)
            app.buttons["guide-next"].tap()
            tapGuideBack()
            XCTAssertTrue(app.buttons["guide-next"].isHittable)
            for _ in 0..<3 { app.buttons["guide-next"].tap() }
            openGuideFromSettings(language)
            for orientation in isPad ? [UIDeviceOrientation.portrait, .landscapeLeft] : [.portrait] {
                XCUIDevice.shared.orientation = orientation
                let close = app.navigationBars.buttons["guide-close"]
                XCTAssertTrue(close.waitForExistence(timeout: 5))
                XCTAssertTrue(close.isHittable)
                capture("native-sheet-\(language)-\(orientation.rawValue)")
            }
            app.buttons["guide-next"].tap()
            tapGuideBack()
            app.buttons["guide-close"].tap()
            assertGuideDismissed()
        }
    }

    func assertGuideSafariHandoff() {
        XCTAssertTrue(app.buttons["open-safari-settings"].isHittable)
        app.buttons["open-safari-settings"].tap()
        let systemSettings = XCUIApplication(bundleIdentifier: "com.apple.Preferences")
        if #available(iOS 26.2, *), systemSettings.wait(for: .runningForeground, timeout: 15) {
            let result = XCTAttachment(string: "settingsAppOpened=true\nextensionDetailVerified=false\n\(systemSettings.debugDescription)")
            result.name = "settings-handoff-observation"
            result.lifetime = .keepAlways
            add(result)
        } else {
            XCTAssertTrue(app.staticTexts["設定アプリを開く"].waitForExistence(timeout: 10))
            capture("manual-settings-fallback")
            app.buttons["settings-help-close"].tap()
        }
        app.activate()
        XCTAssertTrue(app.buttons["open-safari-settings"].waitForExistence(timeout: 5), "Returning from settings help must preserve the guide page")
    }
}
