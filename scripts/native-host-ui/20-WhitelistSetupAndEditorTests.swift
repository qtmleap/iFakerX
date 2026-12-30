import UIKit
import XCTest

extension NativeHostFlowTests {
    func testWhitelistIsEditableBeforeSafariActivation() {
        continueAfterFailure = false
        defer { app.terminate(); XCUIDevice.shared.orientation = .portrait }
        launch("ja", appearance: "ダーク")
        tapTab("tab-whitelist", fallback: "除外サイト")
        XCTAssertTrue(app.navigationBars["除外サイト"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "ホワイトリスト")).firstMatch.exists)
        let orientations: [UIDeviceOrientation] = isPad ? [.portrait, .landscapeLeft] : [.portrait]
        for orientation in orientations {
            rotateSettings(orientation)
            let add = app.buttons["excluded-add"]
            XCTAssertTrue(add.waitForExistence(timeout: 10))
            XCTAssertTrue(add.isEnabled)
            XCTAssertTrue(add.isHittable)
            XCTAssertFalse(app.buttons["excluded-activate"].exists)
            let footer = app.staticTexts["excluded-footer"]
            XCTAssertTrue(footer.waitForExistence(timeout: 5))
            XCTAssertEqual(footer.label, "これらのサイトではiFakerXは動作しません。")
            let empty = app.staticTexts["登録されたサイトはありません。"]
            XCTAssertGreaterThanOrEqual(footer.frame.minY, empty.frame.maxY)
            XCTAssertTrue(app.buttons["excluded-empty-add"].isHittable, "The empty state offers the same action")
            capture("whitelist-ready-\(orientation.rawValue)")
            add.tap()
            XCTAssertTrue(app.textFields["excluded-origin"].waitForExistence(timeout: 5))
            app.buttons["editor-cancel"].tap()
        }
    }

    func testSetupStandardBothLanguages() {
        continueAfterFailure = false
        defer { app.terminate() }
        for language in ["en", "ja"] {
            launch(language, guide: true)
            XCTAssertTrue(app.buttons["guide-next"].waitForExistence(timeout: 20))
            for page in 1 ... 2 {
                waitForGuidePage(page)
                XCTAssertTrue(app.buttons["guide-later"].isHittable)
                assertGuideFits()
                capture("setup-\(language)-\(page)")
                if page == 1 { app.buttons["guide-next"].tap() }
            }
            // The second page's primary action leaves for Safari settings unless the extension is already on.
            app.buttons["guide-later"].tap()
            assertGuideDismissed()
            XCTAssertTrue(app.staticTexts["extension-status"].waitForExistence(timeout: 10))
        }
    }

    func testPadGuideKeepsActionWithCopy() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "Regular iPad layout regression")
        continueAfterFailure = false
        defer { app.terminate(); XCUIDevice.shared.orientation = .portrait }
        for language in ["en", "ja"] {
            launch(language, guide: true)
            XCTAssertTrue(app.buttons["guide-next"].waitForExistence(timeout: 20))
            XCTAssertFalse(app.buttons["guide-close"].exists)
            for page in 1 ... 2 {
                waitForGuidePage(page)
                assertPadGuideGrouping()
                capture("centered-\(language)-\(page)-portrait")
                rotate(.landscapeLeft)
                waitForGuidePage(page)
                assertPadGuideGrouping()
                capture("centered-\(language)-\(page)-landscape")
                rotate(.portrait)
                if page == 1 { app.buttons["guide-next"].tap() }
            }
            app.buttons["guide-later"].tap()
            assertGuideDismissed()
            openGuideFromSettings(language)
            XCTAssertTrue(app.buttons["guide-close"].waitForExistence(timeout: 5))
            assertPadGuideGrouping()
            capture("centered-replay-\(language)")
            app.buttons["guide-close"].tap()
            assertGuideDismissed()
        }
    }

    func assertPadGuideGrouping() {
        assertGuideFits()
        let action = app.buttons["guide-next"].frame
        let lastText = guideText("guide-last-text").frame
        let window = app.windows.firstMatch.frame
        XCTAssertGreaterThanOrEqual(action.minY - lastText.maxY, 10)
        XCTAssertLessThanOrEqual(action.width, 480)
        XCTAssertEqual(action.midX, window.midX, accuracy: 2)
        if window.height > window.width && !app.buttons["guide-close"].exists {
            XCTAssertGreaterThan(action.maxY, window.height * 0.85, "The action must use the shared bottom footer")
        }
    }

    func testSetupAccessibilityAllPages() {
        continueAfterFailure = false
        defer { app.terminate(); app.launchArguments = []; XCUIDevice.shared.orientation = .portrait }
        for language in ["en", "ja"] {
            launch(language, guide: true, largeText: true)
            XCTAssertTrue(app.buttons["guide-next"].waitForExistence(timeout: 20))
            XCTAssertGreaterThan(guideText("guide-title").frame.height, 70, "The accessibility category must affect rendered text")
            for page in 1 ... 2 {
                waitForGuidePage(page)
                assertAccessibleGuide()
                XCTAssertTrue(app.buttons["guide-later"].isHittable)
                capture("accessibility-\(language)-\(page)-portrait")
                if isPad {
                    rotate(.landscapeLeft)
                    assertAccessibleGuide()
                    capture("accessibility-\(language)-\(page)-landscape")
                } else {
                    XCUIDevice.shared.orientation = .landscapeLeft
                    assertAccessibleGuide()
                    let frame = app.windows.firstMatch.frame
                    XCTAssertGreaterThan(frame.height, frame.width, "iPhone must stay in portrait when the device turns")
                }
                rotate(.portrait)
                if page == 1 { app.buttons["guide-next"].tap() }
            }
        }
    }

    func testNativeEditorsPersistAcrossRelaunch() {
        continueAfterFailure = false
        defer { app.terminate() }
        launch()
        activateIfNeeded()
        tapTab("tab-whitelist", fallback: "Excluded sites")
        app.buttons["excluded-add"].tap()
        let origin = app.textFields["excluded-origin"]
        XCTAssertTrue(origin.waitForExistence(timeout: 5))
        origin.tap()
        origin.typeText("https://EXAMPLE.org/path")
        app.buttons["excluded-save"].tap()
        XCTAssertTrue(app.staticTexts["https://example.org"].waitForExistence(timeout: 5))
        assertReloadToastDismissesItself()
        capture("native-excluded-saved")
        launch()
        tapTab("tab-whitelist", fallback: "Excluded sites")
        XCTAssertTrue(app.staticTexts["https://example.org"].waitForExistence(timeout: 5))
        tapTab("tab-settings", fallback: "Settings")
        openSettingsDestination("site-behavior-link")
        app.buttons["site-add"].tap()
        let siteOrigin = app.textFields["site-origin"]
        XCTAssertTrue(siteOrigin.waitForExistence(timeout: 5))
        siteOrigin.tap()
        siteOrigin.typeText("https://signup.example.org")
        app.buttons["site-mode"].tap()
        app.buttons["Automatic"].tap()
        XCTAssertTrue(app.alerts["Allow automatic filling?"].waitForExistence(timeout: 5))
        app.alerts.buttons["Cancel"].tap()
        XCTAssertTrue(app.buttons["site-mode"].label.contains("Confirm"))
        app.buttons["site-mode"].tap()
        app.buttons["Automatic"].tap()
        app.alerts.buttons["Allow"].tap()
        app.buttons["site-save"].tap()
        XCTAssertTrue(app.staticTexts["https://signup.example.org"].waitForExistence(timeout: 5))
        capture("native-site-saved")
        launch()
        tapTab("tab-settings", fallback: "Settings")
        openSettingsDestination("site-behavior-link")
        app.buttons["site-row-https://signup.example.org"].tap()
        XCTAssertTrue(app.buttons["site-mode"].label.contains("Automatic"))
        XCTAssertEqual(app.switches["site-password"].value as? String, "0")
        XCTAssertEqual(app.switches["site-phone"].value as? String, "0")
        capture("native-site-relaunched")
        assertMovingAutomaticSiteAsksAgain()
        swipeToDelete("site-delete-https://moved.example.org")
        answerDeletion("site-delete-confirm", naming: "https://moved.example.org")
        XCTAssertTrue(app.buttons["site-row-https://moved.example.org"].waitForNonExistence(timeout: 5))
        leaveSettingsDestination()
        tapTab("tab-whitelist", fallback: "Excluded sites")
        swipeToDelete("excluded-delete-https://example.org")
        answerDeletion("excluded-delete-confirm", naming: "https://example.org", cancel: true)
        XCTAssertTrue(app.staticTexts["https://example.org"].waitForExistence(timeout: 5), "Cancelling must keep the site")
        swipeToDelete("excluded-delete-https://example.org")
        answerDeletion("excluded-delete-confirm", naming: "https://example.org")
        XCTAssertTrue(app.staticTexts["https://example.org"].waitForNonExistence(timeout: 5))
    }

    /// Starts in the open editor of an automatic rule and saves it for another host.
    private func assertMovingAutomaticSiteAsksAgain() {
        let origin = app.textFields["site-origin"]
        let alert = app.alerts["Allow automatic filling?"]
        let named = alert.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "https://moved.example.org")).firstMatch
        replaceText(in: origin, with: "https://MOVED.example.org/path")
        app.buttons["site-save"].tap()
        XCTAssertTrue(alert.waitForExistence(timeout: 5), "A new host needs its own approval")
        XCTAssertTrue(named.exists, "The alert must name the new host")
        capture("native-site-moved-consent")
        alert.buttons["Cancel"].tap()
        XCTAssertTrue(alert.waitForNonExistence(timeout: 5))
        XCTAssertTrue(origin.exists, "Declining must keep the editor open without saving")
        app.buttons["site-save"].tap()
        XCTAssertTrue(alert.waitForExistence(timeout: 5))
        alert.buttons["Allow"].tap()
        XCTAssertTrue(origin.waitForNonExistence(timeout: 5), "Approving must save the rule")
        XCTAssertTrue(app.buttons["site-row-https://moved.example.org"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["site-row-https://signup.example.org"].exists)
    }
}
