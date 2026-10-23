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

    #if DEBUG && IFAKERX_HME_EXPERIMENT
    func testHmeSettingPersistsAndIsLocalized() {
        continueAfterFailure = false
        defer { app.terminate(); XCUIDevice.shared.orientation = .portrait }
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
