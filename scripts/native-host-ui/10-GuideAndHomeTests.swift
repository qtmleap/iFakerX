import XCTest
import UIKit

extension NativeHostFlowTests {
    func testCompletedHomeKeepsGuideInSettings() {
        continueAfterFailure = false
        defer { app.terminate(); XCUIDevice.shared.orientation = .portrait }
        for language in ["en", "ja"] {
            launch(language)
            for orientation in isPad ? [UIDeviceOrientation.portrait, .landscapeLeft] : [.portrait] {
                rotateSettings(orientation)
                XCTAssertTrue(app.staticTexts["extension-status"].waitForExistence(timeout: 10))
                XCTAssertFalse(app.buttons["show-guide"].exists)
                XCTAssertFalse(app.navigationBars.buttons[language == "ja" ? "使い方" : "How to use"].exists)
                capture("home-no-guide-\(language)-\(orientation.rawValue)")
                openGuideFromSettings(language)
                XCTAssertTrue(app.buttons["guide-close"].waitForExistence(timeout: 5))
                app.buttons["guide-close"].tap()
                assertGuideDismissed()
                XCTAssertTrue(visibleSettingsRow("show-guide").isHittable)
                tapTab("tab-home", fallback: language == "ja" ? "ホーム" : "Home")
            }
        }
    }

    func testGuideObservedGateAndPinnedFooter() {
        for language in ["en", "ja"] {
            for orientation in isPad ? [UIDeviceOrientation.portrait, .landscapeLeft] : [.portrait] {
                assertGuideObservedGate(language, orientation: orientation)
            }
        }
    }

    func assertGuideObservedGate(_ language: String, orientation: UIDeviceOrientation) {
        continueAfterFailure = false
        defer { app.terminate(); XCUIDevice.shared.orientation = .portrait }
        launch(language)
        tapTab("tab-settings", fallback: language == "ja" ? "設定" : "Settings")
        app.buttons[language == "ja" ? "使い方" : "How to use"].tap()
        XCTAssertTrue(app.buttons["guide-close"].waitForExistence(timeout: 5))
        rotate(orientation)
        let next = app.buttons["guide-next"]
        XCTAssertTrue(next.isEnabled)
        let intro = next.frame
        let introTitle = app.staticTexts["guide-title"].frame
        let introBody = app.descendants(matching: .any).matching(identifier: "guide-body-start").firstMatch.frame
        capture("guide-sheet-intro-\(language)-\(orientation.rawValue)")
        next.tap()
        let status = app.staticTexts["guide-extension-status"]
        let manual = app.switches["guide-manual-enabled"]
        let settled = expectation(for: NSPredicate { _, _ in
            manual.exists || status.exists && status.label != (language == "ja" ? "確認中" : "Checking extension")
        }, evaluatedWith: app)
        wait(for: [settled], timeout: 15)
        XCTAssertEqual(next.frame, intro)
        XCTAssertEqual(app.staticTexts["guide-title"].frame.minY, introTitle.minY, accuracy: 1)
        let body = app.descendants(matching: .any).matching(identifier: "guide-body-start").firstMatch.frame
        XCTAssertEqual(body.minX, introBody.minX, accuracy: 1)
        XCTAssertEqual(body.minY, introBody.minY, accuracy: 1)
        XCTAssertEqual(next.frame.midX, body.midX, accuracy: 1)
        if isPad { XCTAssertLessThanOrEqual(next.frame.width, 320) }
        capture("guide-sheet-extension-\(language)-\(orientation.rawValue)")
        if manual.exists {
            XCTAssertFalse(next.isEnabled)
            manual.tap()
            XCTAssertTrue(next.isEnabled)
        } else {
            XCTAssertEqual(next.isEnabled, status.label == (language == "ja" ? "機能拡張はオン" : "Extension is on"))
            if !next.isEnabled {
                XCTAssertTrue(app.buttons["guide-check-again"].exists)
                XCTAssertEqual(app.staticTexts["guide-title"].label, language == "ja" ? "機能拡張をオン" : "Enable the extension")
            }
        }
        if next.isEnabled {
            next.tap()
            XCTAssertEqual(next.frame, intro)
            XCTAssertEqual(app.staticTexts["guide-title"].frame.minY, introTitle.minY, accuracy: 1)
            capture("guide-sheet-final-\(language)-\(orientation.rawValue)")
        }
        app.buttons["guide-close"].tap()
        assertGuideDismissed()
    }

    func testHomeUsesObservedSafariState() {
        continueAfterFailure = false
        defer { app.terminate(); XCUIDevice.shared.orientation = .portrait }
        for language in ["ja", "en"] {
            launch(language)
            let title = app.staticTexts["home-title"]
            XCTAssertTrue(title.waitForExistence(timeout: 20))
            XCTAssertEqual(title.label, "iFakerX")
            let status = app.staticTexts["extension-status"]
            let settled = expectation(for: NSPredicate { _, _ in
                status.exists && !["確認中", "Checking extension"].contains(status.label)
            }, evaluatedWith: app)
            wait(for: [settled], timeout: 15)
            let allowed = language == "ja" ? ["有効", "無効", "Safariの設定を確認"] : ["Enabled", "Disabled", "Check Safari settings"]
            XCTAssertTrue(allowed.contains(status.label), status.label)
            XCTAssertGreaterThanOrEqual(status.frame.height, 32, "Home status must use a large, readable font")
            XCTAssertFalse(app.staticTexts["動作範囲を確認済み"].exists)
            XCTAssertFalse(app.staticTexts["Scope confirmed"].exists)
            XCTAssertTrue(app.buttons["home-safari-settings"].isHittable)
            capture("home-state-\(language)-portrait")
            if isPad {
                XCUIDevice.shared.orientation = .landscapeLeft
                let rotated = expectation(for: NSPredicate { [self] _, _ in
                    let frame = app.windows.firstMatch.frame
                    return frame.width > frame.height && app.buttons["home-safari-settings"].isHittable
                }, evaluatedWith: app)
                wait(for: [rotated], timeout: 10)
                XCTAssertTrue(app.windows.firstMatch.frame.contains(title.frame))
                XCTAssertTrue(app.windows.firstMatch.frame.contains(status.frame))
                capture("home-state-\(language)-landscape")
                XCUIDevice.shared.orientation = .portrait
            }
        }
    }

    func assertPadHomeGeometry() {
        let viewport = app.descendants(matching: .any).matching(identifier: "home-ipad-layout").firstMatch
        let primary = app.buttons["home-safari-settings"]
        let window = app.windows.firstMatch.frame
        XCTAssertGreaterThan(primary.frame.minY, window.minY + window.height * 0.75, "iPad Home actions must be near the bottom, not attached to the header")
        XCTAssertEqual(primary.frame.width, 320, accuracy: 2)
        XCTAssertEqual(primary.frame.height, 52, accuracy: 2)
        XCTAssertTrue(viewport.exists)
        XCTAssertEqual(primary.frame.midX, window.midX, accuracy: 2)
        XCTAssertEqual(primary.frame.maxY, window.maxY - 56, accuracy: 4)
        let indicator = app.descendants(matching: .any).matching(identifier: "home-status-indicator").firstMatch
        XCTAssertTrue(indicator.exists)
        XCTAssertEqual(indicator.frame.midX, window.midX, accuracy: 2)
        XCTAssertEqual(indicator.frame.minY + 66, window.midY, accuracy: 3, "The mark itself must remain centered")
        XCTAssertEqual(indicator.frame.height, 150 + app.staticTexts["extension-status"].frame.height, accuracy: 3)
        XCTAssertGreaterThanOrEqual(app.images["LargeIcon"].firstMatch.frame.minY, app.navigationBars.firstMatch.frame.maxY, "The header must clear Safari app navigation")
        XCTAssertEqual(app.images["LargeIcon"].firstMatch.frame.midX, window.midX, accuracy: 2)
        XCTAssertEqual(app.staticTexts["home-title"].frame.midX, window.midX, accuracy: 2)
        XCTAssertLessThan(app.images["LargeIcon"].firstMatch.frame.maxY, app.staticTexts["home-title"].frame.minY)
        XCTAssertGreaterThanOrEqual(app.staticTexts["extension-status"].frame.minY, indicator.frame.minY + 132)
        XCTAssertLessThan(app.staticTexts["extension-status"].frame.maxY, primary.frame.minY)
        XCTAssertFalse(app.scrollViews.allElementsBoundByIndex.contains { $0.isHittable }, "Standard iPad Home must fit without scrolling")
        XCTAssertTrue(primary.isHittable)
        print("HOME_GEOMETRY window=\(window) primary=\(primary.frame) indicator=\(indicator.frame)")
    }

    func testPadHomeButtonsUseBottomQuarter() throws {
        try XCTSkipUnless(isPad, "Regular iPad Home regression")
        continueAfterFailure = false
        defer { app.terminate(); XCUIDevice.shared.orientation = .portrait }
        for (name, orientation) in [("portrait", UIDeviceOrientation.portrait), ("landscape", UIDeviceOrientation.landscapeLeft)] {
            app.terminate()
            XCUIDevice.shared.orientation = orientation
            launch("ja", appearance: "ダーク")
            XCTAssertTrue(app.staticTexts["home-title"].waitForExistence(timeout: 20))
            let settled = expectation(for: NSPredicate { [self] _, _ in
                let frame = app.windows.firstMatch.frame
                return (name == "portrait" ? frame.height > frame.width : frame.width > frame.height) && app.buttons["home-safari-settings"].isHittable
            }, evaluatedWith: app)
            wait(for: [settled], timeout: 10)
            assertPadHomeGeometry()
            capture("home-ipad-bottom-\(name)")
            XCTAssertFalse(app.buttons["native-activate"].exists)
            XCTAssertFalse(app.buttons["サイトの許可手順"].exists)
        }
    }

    func testPadHomeLargeTextKeepsActionsReachable() throws {
        try XCTSkipUnless(isPad, "iPad Home accessibility fallback")
        continueAfterFailure = false
        defer { app.terminate(); XCUIDevice.shared.orientation = .portrait }
        app.terminate()
        XCUIDevice.shared.orientation = .landscapeLeft
        launch("en", largeText: true)
        let settings = app.buttons["home-safari-settings"]
        XCTAssertTrue(settings.waitForExistence(timeout: 20))
        let fallback = app.scrollViews["home-ipad-scroll"]
        XCTAssertTrue(settings.isHittable)
        XCTAssertTrue(app.windows.firstMatch.frame.contains(settings.frame))
        XCTAssertLessThanOrEqual(settings.frame.maxY, app.windows.firstMatch.frame.maxY - 20)
        let primary = settings
        XCTAssertTrue(primary.isHittable)
        XCTAssertTrue(app.windows.firstMatch.frame.contains(primary.frame))
        XCTAssertGreaterThanOrEqual(app.images["LargeIcon"].firstMatch.frame.minY, app.navigationBars.firstMatch.frame.maxY)
        let status = app.staticTexts["extension-status"]
        if app.windows.firstMatch.frame.height <= 900 {
            XCTAssertTrue(fallback.waitForExistence(timeout: 5), "A short iPad window with accessibility text must exercise the fallback")
        }
        if fallback.exists {
            XCTAssertFalse(fallback.frame.intersects(primary.frame), "Primary action must stay outside scrolling content")
            XCTAssertFalse(fallback.frame.intersects(settings.frame))
            for _ in 0..<8 {
                if status.exists && fallback.frame.contains(status.frame) { break }
                fallback.swipeUp()
            }
            XCTAssertTrue(fallback.frame.contains(status.frame), "Large status text must remain reachable")
        } else {
            XCTAssertTrue(app.windows.firstMatch.frame.contains(status.frame))
            XCTAssertLessThan(status.frame.maxY, settings.frame.minY)
        }
        XCTAssertTrue(settings.isHittable, "Actions must stay outside the scroll fallback")
        capture("home-ipad-bottom-large-text")
    }
}
