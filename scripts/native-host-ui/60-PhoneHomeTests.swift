import XCTest
import UIKit

extension NativeHostFlowTests {
    func testPhoneHomePinsSettingsAboveTabBar() throws {
        try XCTSkipIf(isPad, "Phone Home layout")
        continueAfterFailure = false
        defer { app.terminate() }
        for (language, appearance) in [("en", "ライト"), ("ja", "ライト"), ("en", "ダーク")] {
            launch(language, appearance: appearance)
            assertPhoneHomeFooter()
            capture("home-phone-bottom-\(language)-\(appearance)")
        }
    }

    func testPhoneHomeLargeTextKeepsSettingsFixed() throws {
        try XCTSkipIf(isPad, "Phone Home accessibility layout")
        continueAfterFailure = false
        defer { app.terminate(); XCUIDevice.shared.orientation = .portrait }
        launch("en", largeText: true)
        assertPhoneHomeFooter()
        capture("home-phone-bottom-large-text-portrait")
        let button = app.buttons["home-safari-settings"]
        let fixedFrame = button.frame
        let scroll = app.scrollViews["home-phone-scroll"]
        scroll.swipeUp()
        XCTAssertEqual(button.frame, fixedFrame)
        for _ in 0..<4 {
            let status = app.staticTexts["extension-status"]
            if status.exists && scroll.frame.contains(status.frame) { break }
            scroll.swipeUp()
        }
        XCTAssertTrue(scroll.frame.contains(app.staticTexts["extension-status"].frame))
        assertPhoneHomeFooter()
        capture("home-phone-bottom-large-text-scrolled")
    }

    func testHomeSupportedOrientations() {
        continueAfterFailure = false
        defer { app.terminate(); XCUIDevice.shared.orientation = .portrait }
        launch("en")
        for orientation in [UIDeviceOrientation.landscapeLeft, .landscapeRight, .portraitUpsideDown] {
            if isPad {
                rotateSettings(orientation)
            } else {
                XCUIDevice.shared.orientation = orientation
                let rotated = expectation(for: NSPredicate { [self] _, _ in
                    let frame = app.windows.firstMatch.frame
                    return frame.width > frame.height
                }, evaluatedWith: app)
                rotated.isInverted = true
                wait(for: [rotated], timeout: 2)
                assertPhoneHomeFooter()
            }
            print("SUPPORTED_ORIENTATION device=\(orientation.rawValue) window=\(app.windows.firstMatch.frame) iPad=\(isPad)")
        }
        rotateSettings(.portrait)
    }

    func assertPhoneHomeFooter() {
        let button = app.buttons["home-safari-settings"]
        let tabs = app.tabBars.firstMatch
        XCTAssertTrue(button.waitForExistence(timeout: 15))
        XCTAssertTrue(tabs.exists)
        print("PHONE_HOME_GEOMETRY window=\(app.windows.firstMatch.frame) button=\(button.frame) tabs=\(tabs.frame)")
        XCTAssertEqual(tabs.frame.minY - button.frame.maxY, 24, accuracy: 2)
        XCTAssertEqual(button.frame.midX, app.windows.firstMatch.frame.midX, accuracy: 2)
        XCTAssertTrue(button.isHittable)
        let scroll = app.scrollViews["home-phone-scroll"]
        XCTAssertTrue(scroll.exists)
        XCTAssertGreaterThan(scroll.frame.height, 0)
        XCTAssertLessThanOrEqual(scroll.frame.maxY, button.frame.minY)
        XCTAssertFalse(scroll.frame.intersects(button.frame))
    }
}
