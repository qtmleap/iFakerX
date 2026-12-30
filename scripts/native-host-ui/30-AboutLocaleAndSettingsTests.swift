import UIKit
import XCTest

extension NativeHostFlowTests {
    func testAboutTaglineAndPrivacy() {
        continueAfterFailure = false
        defer { app.terminate(); XCUIDevice.shared.orientation = .portrait }
        for language in ["ja", "en"] {
            launch(language)
            tapTab("tab-settings", fallback: language == "ja" ? "設定" : "Settings")
            openSettingsDestination("about-link")
            XCTAssertTrue(app.staticTexts["app-version"].waitForExistence(timeout: 5))
            let tagline = language == "ja" ? "不必要な個人情報は、提供しない。" : "Don’t share personal information unnecessarily."
            XCTAssertTrue(app.staticTexts[tagline].isHittable)
            capture("about-\(language)")
            let expiry = app.descendants(matching: .any).matching(identifier: "phone-data-expiry").firstMatch
            for _ in 0 ..< 3 where !expiry.exists { app.swipeUp() }
            XCTAssertTrue(expiry.exists, "About names the data sources and when the phone data expires")
            for identifier in ["privacy-policy-link", "support-link"] {
                let link = app.descendants(matching: .any).matching(identifier: identifier).firstMatch
                for _ in 0 ..< 3 where !link.exists || !link.isHittable { app.swipeUp() }
                XCTAssertTrue(link.exists, identifier)
                XCTAssertTrue(link.isHittable, identifier)
            }
            app.buttons["privacy-link"].tap()
            XCTAssertTrue(app.navigationBars[language == "ja" ? "プライバシー" : "Privacy"].waitForExistence(timeout: 5))
            let limit = language == "ja" ? "入力先のサイトは値を読み取れます" : "The website can read filled values"
            XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", limit)).firstMatch.exists, "Privacy copy must state its limit")
        }
    }

    func testLocaleAndAppearanceMatrix() throws {
        continueAfterFailure = false
        let expectedVersion = try expectedAppVersion()
        defer { app.terminate() }
        for language in ["en", "ja"] {
            for appearance in ["ライト", "ダーク"] {
                launch(language, appearance: appearance)
                activateIfNeeded()
                XCTAssertFalse(app.staticTexts["home-title"].exists)
                capture("home-\(language)-\(appearance)")
                tapTab("tab-settings", fallback: language == "ja" ? "設定" : "Settings")
                XCTAssertTrue(settingsRow("site-behavior-link").waitForExistence(timeout: 5))
                if appearance == "ダーク" { assertDarkBackground() }
                capture("settings-\(language)-\(appearance)")
                openSettingsDestination("about-link")
                XCTAssertTrue(app.staticTexts["app-version"].waitForExistence(timeout: 5))
                XCTAssertEqual(app.staticTexts["app-version"].label, expectedVersion)
                capture("about-\(language)-\(appearance)")
                app.buttons["privacy-link"].tap()
                XCTAssertTrue(app.navigationBars[language == "ja" ? "プライバシー" : "Privacy"].waitForExistence(timeout: 5))
                capture("privacy-\(language)-\(appearance)")
            }
        }
    }

    func testGlobalDefaultsEditor() {
        continueAfterFailure = false
        defer { app.terminate(); XCUIDevice.shared.orientation = .portrait }
        launch(appearance: nil)
        tapTab("tab-settings", fallback: "Settings")
        visibleSettingsRow("native-reset").tap()
        let reset = app.alerts["Reset app settings?"]
        XCTAssertTrue(reset.waitForExistence(timeout: 5))
        reset.buttons["Reset"].tap()
        openSettingsDestination("site-behavior-link")
        let defaults = app.buttons["defaults-link"].firstMatch
        XCTAssertTrue(defaults.waitForExistence(timeout: 5), "Default behavior must precede site overrides")
        XCTAssertEqual(defaults.label, "Default behavior")
        defaults.tap()
        XCTAssertTrue(app.navigationBars["Default behavior"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["defaults-trigger"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["defaults-trigger"].label.contains("When the page opens"))
        XCTAssertTrue(app.buttons["defaults-mode"].label.contains("Confirm"))
        XCTAssertEqual(app.switches["defaults-password"].value as? String, "0")
        XCTAssertEqual(app.switches["defaults-phone"].value as? String, "0")
        XCTAssertTrue(app.staticTexts["defaults-phone-note"].exists)
        XCTAssertGreaterThanOrEqual(app.staticTexts["defaults-phone-note"].frame.minY, app.switches["defaults-phone"].frame.maxY)
        for identifier in ["defaults-digits", "defaults-symbols"] {
            XCTAssertFalse(app.switches[identifier].exists, "The password policy is collapsed while passwords are off")
        }
        XCTAssertFalse(app.steppers["defaults-length"].exists)
        let bar = app.navigationBars["Default behavior"]
        // The reset shows the reminder too, and a second save would not restart its timer.
        XCTAssertTrue(app.staticTexts["reload-needed"].waitForNonExistence(timeout: 12))
        revealAndSet("defaults-password", on: true, under: bar)
        assertReloadToastDismissesItself()
        for identifier in ["defaults-digits", "defaults-lowercase", "defaults-uppercase", "defaults-symbols"] {
            XCTAssertEqual(app.switches[identifier].value as? String, "1")
        }
        reveal(app.buttons["defaults-length-Increment"], under: bar)
        XCTAssertEqual(app.steppers["defaults-length"].value as? String, "32")
        app.buttons["defaults-length-Increment"].tap()
        XCTAssertEqual(app.steppers["defaults-length"].value as? String, "33")
        for identifier in ["defaults-digits", "defaults-lowercase", "defaults-uppercase"] {
            revealAndSet(identifier, on: false, under: bar, searchingUp: true)
        }
        reveal(app.switches["defaults-symbols"], under: bar)
        XCTAssertFalse(app.switches["defaults-symbols"].isEnabled)
        for identifier in ["defaults-digits", "defaults-lowercase", "defaults-uppercase"] {
            revealAndSet(identifier, on: true, under: bar, searchingUp: true)
        }
        capture("global-defaults-initial")
        reveal(app.buttons["defaults-trigger"], under: bar, searchingUp: true)
        app.buttons["defaults-trigger"].tap()
        app.buttons["When a registration field is focused"].tap()
        app.buttons["defaults-name"].tap()
        app.buttons["Neutral"].tap()
        app.buttons["defaults-mode"].tap()
        app.buttons["Automatic"].tap()
        let consent = app.alerts.firstMatch
        XCTAssertTrue(consent.waitForExistence(timeout: 5))
        consent.buttons["Cancel"].tap()
        XCTAssertTrue(app.buttons["defaults-mode"].label.contains("Confirm"))
        XCTAssertFalse(app.buttons["defaults-save"].exists)
        XCTAssertEqual(app.navigationBars.matching(identifier: "Default behavior").count, 1)
        let back = app.navigationBars["Default behavior"].buttons["Site behavior"]
        XCTAssertTrue(back.waitForExistence(timeout: 5))
        back.tap()
        XCTAssertTrue(defaults.waitForExistence(timeout: 5))
        defaults.tap()
        XCTAssertTrue(app.buttons["defaults-trigger"].label.contains("When a registration field is focused"))
        XCTAssertTrue(app.buttons["defaults-name"].label.contains("Neutral"))
        reveal(app.buttons["defaults-length-Decrement"], under: bar)
        XCTAssertEqual(app.steppers["defaults-length"].value as? String, "33")
        app.buttons["defaults-length-Decrement"].tap()
        XCTAssertEqual(app.steppers["defaults-length"].value as? String, "32")
        capture("global-defaults-saved")
        revealAndSet("defaults-password", on: false, under: bar, searchingUp: true)
        XCTAssertTrue(app.steppers["defaults-length"].waitForNonExistence(timeout: 5), "Turning passwords off collapses the policy")
        if isPad {
            XCUIDevice.shared.orientation = .landscapeLeft
            XCTAssertFalse(app.buttons["defaults-save"].exists)
            capture("global-defaults-landscape")
            openSettingsDestination("about-link")
            openSettingsDestination("site-behavior-link")
            XCTAssertFalse(app.buttons["defaults-trigger"].exists)
            XCTAssertTrue(defaults.waitForExistence(timeout: 5))
            defaults.tap()
            XCTAssertTrue(app.buttons["defaults-name"].label.contains("Neutral"))
        }
    }

    func testPadSettingsUsesTwoColumnSplit() throws {
        try XCTSkipUnless(isPad, "Regular iPad split regression")
        continueAfterFailure = false
        defer { app.terminate(); XCUIDevice.shared.orientation = .portrait }
        launch(appearance: nil)
        tapTab("tab-settings", fallback: "Settings")
        visibleSettingsRow("native-reset").tap()
        let reset = app.alerts["Reset app settings?"]
        XCTAssertTrue(reset.waitForExistence(timeout: 5))
        reset.buttons["Reset"].tap()
        for orientation in [UIDeviceOrientation.landscapeLeft, .portrait] {
            rotateSettings(orientation)
            openSettingsDestination("about-link")
            let window = app.windows.firstMatch.frame
            let sidebar = settingsRow("about-link").frame
            XCTAssertLessThanOrEqual(sidebar.maxX, 360, "Sidebar rows must stay in a narrow leading column")
            XCTAssertLessThan(sidebar.width, window.width / 2)
        }
        rotateSettings(.landscapeLeft)
        revealSidebarIfNeeded()
        openSettingsDestination("site-behavior-link")
        let add = app.buttons["site-add"]
        XCTAssertTrue(add.waitForExistence(timeout: 5), "Site behavior is available without scope review")
        let sidebar = app.descendants(matching: .any).matching(identifier: "settings-sidebar").firstMatch
        XCTAssertGreaterThan(add.frame.minX, sidebar.frame.maxX, "Detail must sit beside the sidebar")
        XCTAssertFalse(app.buttons["settings-detail-activate"].exists)
        capture("pad-split-ready")
        openSettingsDestination("about-link")
        XCTAssertTrue(app.staticTexts["app-version"].waitForExistence(timeout: 5))
        XCTAssertGreaterThan(app.staticTexts["app-version"].frame.minX, sidebar.frame.maxX)
        app.buttons["privacy-link"].tap()
        XCTAssertTrue(app.navigationBars["Privacy"].waitForExistence(timeout: 5))
        app.navigationBars["Privacy"].buttons.matching(NSPredicate(format: "identifier != %@", "ToggleSidebar")).firstMatch.tap()
        visibleSettingsRow("appearance-picker").tap()
        app.buttons["Dark"].tap()
        assertAppearanceValue("Dark")
        assertDarkBackground()
        visibleSettingsRow("appearance-picker").tap()
        app.buttons["Light"].tap()
        assertAppearanceValue("Light")
        assertLightBackground()
        activateFromSettingsIfNeeded()
        openSettingsDestination("site-behavior-link")
        XCTAssertTrue(app.buttons["site-add"].waitForExistence(timeout: 5))
        XCTAssertGreaterThan(app.buttons["site-add"].frame.minX, sidebar.frame.maxX)
        rotateSettings(.portrait)
        XCTAssertTrue(app.buttons["site-add"].waitForExistence(timeout: 10), "Rotation must keep the selected destination")
        app.buttons["site-add"].tap()
        XCTAssertTrue(app.textFields["site-origin"].waitForExistence(timeout: 5))
        app.buttons["editor-cancel"].tap()
        capture("pad-split-active")
    }

    func activateFromSettingsIfNeeded() {
        XCTAssertFalse(app.buttons["settings-activate"].exists)
        XCTAssertTrue(settingsRow("site-behavior-link").waitForExistence(timeout: 10))
    }

    func rotateSettings(_ orientation: UIDeviceOrientation) {
        XCUIDevice.shared.orientation = orientation
        let landscape = orientation == .landscapeLeft || orientation == .landscapeRight
        let settled = expectation(for: NSPredicate { [self] _, _ in
            let frame = app.windows.firstMatch.frame
            return landscape ? frame.width > frame.height : frame.height > frame.width
        }, evaluatedWith: app)
        wait(for: [settled], timeout: 10)
    }
}
