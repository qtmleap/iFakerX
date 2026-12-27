import UIKit
import XCTest

extension NativeHostFlowTests {
    func testGuideReopensFromHomeAndSettings() {
        continueAfterFailure = false
        defer { app.terminate(); XCUIDevice.shared.orientation = .portrait }
        for language in ["en", "ja"] {
            launch(language)
            for orientation in isPad ? [UIDeviceOrientation.portrait, .landscapeLeft] : [.portrait] {
                rotateSettings(orientation)
                XCTAssertTrue(app.staticTexts["extension-status"].waitForExistence(timeout: 10))
                XCTAssertFalse(app.buttons["show-guide"].exists)
                capture("home-\(language)-\(orientation.rawValue)")
                revealOnHome(app.buttons["home-setup-guide"]).tap()
                XCTAssertTrue(app.buttons["guide-close"].waitForExistence(timeout: 5))
                app.buttons["guide-close"].tap()
                assertGuideDismissed()
                openGuideFromSettings(language)
                XCTAssertTrue(app.buttons["guide-close"].waitForExistence(timeout: 5))
                app.buttons["guide-close"].tap()
                assertGuideDismissed()
                XCTAssertTrue(visibleSettingsRow("show-guide").isHittable)
                tapTab("tab-home", fallback: language == "ja" ? "ホーム" : "Home")
            }
        }
    }

    func testGuideCarouselSwipesAndShowsObservedState() {
        for language in ["en", "ja"] {
            for orientation in isPad ? [UIDeviceOrientation.portrait, .landscapeLeft] : [.portrait] {
                assertGuideCarousel(language, orientation: orientation)
            }
        }
    }

    private func assertGuideCarousel(_ language: String, orientation: UIDeviceOrientation) {
        continueAfterFailure = false
        defer { app.terminate(); XCUIDevice.shared.orientation = .portrait }
        launch(language)
        openGuideFromSettings(language)
        XCTAssertTrue(app.buttons["guide-close"].waitForExistence(timeout: 5))
        rotate(orientation)
        let next = app.buttons["guide-next"]
        let continueTitle = language == "ja" ? "次へ" : "Continue"
        waitForGuidePage(1)
        XCTAssertEqual(next.label, continueTitle)
        assertGuideFits()
        let footer = next.frame
        capture("guide-welcome-\(language)-\(orientation.rawValue)")
        app.swipeLeft()
        waitForGuidePage(2)
        XCTAssertEqual(next.frame.midX, footer.midX, accuracy: 1, "The primary action stays outside the pages")
        XCTAssertEqual(next.frame.minY, footer.minY, accuracy: 1)
        assertGuideSetupState(language)
        capture("guide-setup-\(language)-\(orientation.rawValue)")
        app.swipeRight()
        waitForGuidePage(1)
        XCTAssertEqual(next.label, continueTitle)
        app.buttons["guide-page-2"].tap()
        waitForGuidePage(2)
        app.buttons["guide-page-1"].tap()
        waitForGuidePage(1)
        app.buttons["guide-close"].tap()
        assertGuideDismissed()
    }

    /// The simulator decides what Safari reports, so the primary action must agree with the status shown.
    func assertGuideSetupState(_ language: String) {
        let japanese = language == "ja"
        let next = app.buttons["guide-next"]
        let status = app.staticTexts["guide-extension-status"]
        guard #available(iOS 26.2, *) else {
            XCTAssertFalse(status.exists, "No state may be claimed where Safari cannot report it")
            XCTAssertEqual(next.label, japanese ? "設定手順を見る" : "View setup steps")
            let confirm = app.buttons["guide-confirm-manually"]
            XCTAssertEqual(confirm.label, japanese ? "設定しました" : "I’ve turned it on")
            XCTAssertTrue(next.isEnabled && confirm.isEnabled && confirm.isHittable)
            XCTAssertGreaterThanOrEqual(confirm.frame.minY, next.frame.maxY)
            next.tap()
            XCTAssertTrue(app.buttons["settings-help-close"].waitForExistence(timeout: 5), "The primary action shows the setup steps")
            app.buttons["settings-help-close"].tap()
            XCTAssertTrue(app.buttons["settings-help-close"].waitForNonExistence(timeout: 5))
            return
        }
        XCTAssertTrue(status.waitForExistence(timeout: 5))
        let settled = expectation(for: NSPredicate { _, _ in
            status.label != (japanese ? "確認中" : "Checking extension")
        }, evaluatedWith: app)
        wait(for: [settled], timeout: 15)
        let enabled = status.label == (japanese ? "機能拡張はオン" : "Extension is on")
        let expected = enabled ? (japanese ? "はじめる" : "Get Started") : (japanese ? "Safari設定を開く" : "Open Safari Settings")
        XCTAssertEqual(next.label, expected, status.label)
        XCTAssertTrue(next.isEnabled)
        let off = japanese ? ["機能拡張はオフ", "状態を確認できません"] : ["Extension is off", "Extension status unavailable"]
        if off.contains(status.label) { XCTAssertTrue(app.buttons["guide-check-again"].exists) }
    }

    func testHomeUsesObservedSafariState() {
        continueAfterFailure = false
        defer { app.terminate(); XCUIDevice.shared.orientation = .portrait }
        for language in ["ja", "en"] {
            launch(language)
            let japanese = language == "ja"
            let status = app.staticTexts["extension-status"]
            XCTAssertTrue(status.waitForExistence(timeout: 20))
            XCTAssertTrue(app.navigationBars["iFakerX"].exists)
            XCTAssertFalse(app.staticTexts["home-title"].exists, "The navigation title is not repeated")
            let settled = expectation(for: NSPredicate { _, _ in
                status.exists && !["確認中", "Checking extension"].contains(status.label)
            }, evaluatedWith: app)
            wait(for: [settled], timeout: 15)
            let details = japanese
                ? ["有効": "サイトの許可も確認", "機能拡張はオフ": "Safari設定でオンにする", "Safariの設定を確認": "機能拡張と許可を確認", "アプリの設定を確認": "入力補助は停止中です",
                   "設定の再読み込みが必要です": "最新の状態を反映するため、設定を再読み込みしてください。"]
                : ["Enabled": "Check website access", "Extension is off": "Turn it on in Safari",
                   "Check Safari settings": "Check extension and access", "Check app settings": "Filling is stopped",
                   "Reload settings to verify": "Reload to check the current active settings."]
            XCTAssertEqual(app.staticTexts["home-status-detail"].label, details[status.label], status.label)
            capture("home-state-\(language)-portrait")
            if isPad {
                rotateSettings(.landscapeLeft)
                XCTAssertTrue(app.windows.firstMatch.frame.contains(status.frame))
                capture("home-state-\(language)-landscape")
                rotateSettings(.portrait)
            }
        }
    }

    /// Home is a list, so lower rows may need scrolling on a small screen or with large text.
    @discardableResult
    func revealOnHome(_ element: XCUIElement) -> XCUIElement {
        for _ in 0 ..< 12 {
            if element.exists && element.isHittable { break }
            app.swipeUp()
        }
        XCTAssertTrue(element.exists && element.isHittable, "Home must scroll to \(element)")
        return element
    }

    func testPadHomeDashboardInBothOrientations() throws {
        try XCTSkipUnless(isPad, "Regular iPad Home regression")
        continueAfterFailure = false
        defer { app.terminate(); XCUIDevice.shared.orientation = .portrait }
        for (name, orientation) in [("portrait", UIDeviceOrientation.portrait), ("landscape", UIDeviceOrientation.landscapeLeft)] {
            app.terminate()
            XCUIDevice.shared.orientation = orientation
            launch("ja", appearance: "ダーク")
            XCTAssertTrue(app.staticTexts["extension-status"].waitForExistence(timeout: 20))
            rotateSettings(orientation)
            assertDarkBackground()
            assertHomeDashboard()
            capture("home-ipad-\(name)")
            XCTAssertFalse(app.buttons["native-activate"].exists)
        }
    }

    /// The status comes first, its action is reachable, and the overview follows without overlapping it.
    func assertHomeDashboard() {
        let window = app.windows.firstMatch.frame
        let status = app.staticTexts["extension-status"]
        let action = app.buttons.matching(NSPredicate(format: "identifier IN %@", ["home-safari-settings", "home-reload-settings"])).firstMatch
        XCTAssertTrue(action.isHittable)
        XCTAssertTrue(window.contains(action.frame))
        XCTAssertTrue(window.contains(status.frame))
        let overview = ["home-overview-default", "home-excluded-sites", "home-site-overrides", "home-setup-guide"].map { app.buttons[$0].firstMatch }
        for row in overview {
            XCTAssertTrue(row.exists, "\(row)")
            XCTAssertGreaterThanOrEqual(row.frame.minY, action.frame.maxY)
            XCTAssertGreaterThanOrEqual(row.frame.minY, status.frame.maxY)
        }
    }

    func testPadHomeLargeTextKeepsActionsReachable() throws {
        try XCTSkipUnless(isPad, "iPad Home accessibility layout")
        continueAfterFailure = false
        defer { app.terminate(); XCUIDevice.shared.orientation = .portrait }
        app.terminate()
        XCUIDevice.shared.orientation = .landscapeLeft
        launch("en", largeText: true)
        XCTAssertTrue(app.staticTexts["extension-status"].waitForExistence(timeout: 20))
        for identifier in ["home-safari-settings", "home-overview-default", "home-excluded-sites", "home-setup-guide"] {
            revealOnHome(app.buttons[identifier])
        }
        capture("home-ipad-large-text")
    }
}
