import UIKit
import XCTest

extension NativeHostFlowTests {
    /// Older systems cannot report the state, so the status card offers the setup steps and the guide row is left out.
    var homeOverviewIdentifiers: [String] {
        let rows = ["home-overview-default", "home-excluded-sites", "home-site-overrides"]
        if #available(iOS 26.2, *) { return rows + ["home-setup-guide"] }
        return rows
    }

    func testPhoneHomeDashboardLayout() throws {
        try XCTSkipIf(isPad, "Phone Home layout")
        continueAfterFailure = false
        defer { app.terminate() }
        for (language, appearance) in [("en", "ライト"), ("ja", "ライト"), ("en", "ダーク")] {
            launch(language, appearance: appearance)
            assertPhoneHomeDashboard()
            capture("home-phone-\(language)-\(appearance)")
        }
    }

    func testPhoneHomeLargeTextKeepsEveryRowReachable() throws {
        try XCTSkipIf(isPad, "Phone Home accessibility layout")
        continueAfterFailure = false
        defer { app.terminate() }
        launch("en", largeText: true)
        XCTAssertTrue(app.staticTexts["extension-status"].waitForExistence(timeout: 15))
        for identifier in ["home-safari-settings"] + homeOverviewIdentifiers {
            revealOnHome(app.buttons[identifier])
            XCTAssertLessThanOrEqual(app.buttons[identifier].frame.maxY, app.tabBars.firstMatch.frame.maxY)
        }
        capture("home-phone-large-text-scrolled")
    }

    func testHomeOverviewRowsOpenTheirScreens() {
        continueAfterFailure = false
        defer { app.terminate() }
        launch("en")
        revealOnHome(app.buttons["home-excluded-sites"]).tap()
        XCTAssertTrue(app.buttons["excluded-add"].waitForExistence(timeout: 5))
        tapTab("tab-home", fallback: "Home")
        revealOnHome(app.buttons["home-site-overrides"]).tap()
        XCTAssertTrue(app.buttons["site-add"].waitForExistence(timeout: 5))
        tapTab("tab-home", fallback: "Home")
        revealOnHome(app.buttons["home-overview-default"]).tap()
        XCTAssertTrue(app.buttons["defaults-trigger"].waitForExistence(timeout: 5), "Default behavior opens its editor directly")
    }

    func testHomeSupportedOrientations() {
        continueAfterFailure = false
        defer { app.terminate(); XCUIDevice.shared.orientation = .portrait }
        launch("en")
        XCTAssertTrue(app.staticTexts["extension-status"].waitForExistence(timeout: 15))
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
                assertPhoneHomeDashboard()
            }
            print("SUPPORTED_ORIENTATION device=\(orientation.rawValue) window=\(app.windows.firstMatch.frame) iPad=\(isPad)")
        }
        rotateSettings(.portrait)
    }

    func assertPhoneHomeDashboard() {
        XCTAssertTrue(app.staticTexts["extension-status"].waitForExistence(timeout: 15))
        XCTAssertTrue(app.tabBars.firstMatch.exists)
        let window = app.windows.firstMatch.frame
        let action = app.buttons.matching(NSPredicate(format: "identifier IN %@", ["home-safari-settings", "home-reload-settings"])).firstMatch
        XCTAssertTrue(action.isHittable)
        XCTAssertTrue(window.contains(action.frame))
        XCTAssertEqual(action.frame.midX, window.midX, accuracy: 2)
        XCTAssertGreaterThanOrEqual(action.frame.minY, app.staticTexts["extension-status"].frame.maxY)
        XCTAssertLessThan(action.frame.maxY, app.tabBars.firstMatch.frame.minY)
    }
}
