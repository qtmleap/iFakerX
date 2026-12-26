import UIKit
import XCTest

extension NativeHostFlowTests {
    func testStoreCaptureMatrix() throws {
        continueAfterFailure = false
        let expectedVersion = try expectedAppVersion()
        defer { app.terminate(); XCUIDevice.shared.orientation = .portrait }
        XCUIDevice.shared.orientation = .portrait
        for language in ["ja", "en"] {
            for (appearance, theme) in [("ライト", "light"), ("ダーク", "dark")] {
                let prefix = "store-\(isPad ? "ipad" : "iphone")-\(language)-\(theme)"
                launch(language, guide: true, appearance: appearance)
                XCTAssertTrue(app.staticTexts["guide-title"].firstMatch.waitForExistence(timeout: 20))
                if theme == "dark" { assertDarkBackground() } else { assertLightBackground() }
                capture(prefix + "-01-intro")
                app.buttons["guide-next"].tap()
                waitForGuidePage(2)
                capture(prefix + "-02-setup")
                launch(language, appearance: appearance)
                tapTab("tab-whitelist", fallback: language == "ja" ? "除外サイト" : "Excluded sites")
                let row = app.staticTexts["https://example.com"]
                if !row.exists {
                    app.buttons["excluded-add"].tap()
                    let origin = app.textFields["excluded-origin"]
                    XCTAssertTrue(origin.waitForExistence(timeout: 10))
                    origin.tap()
                    origin.typeText("https://example.com")
                    app.buttons["excluded-save"].tap()
                }
                XCTAssertTrue(row.waitForExistence(timeout: 10))
                XCTAssertTrue(app.staticTexts["excluded-footer"].exists)
                XCTAssertTrue(app.staticTexts["reload-needed"].waitForNonExistence(timeout: 12), "Captures must not include the reminder")
                capture(prefix + "-03-whitelist")
                tapTab("tab-settings", fallback: language == "ja" ? "設定" : "Settings")
                openSettingsDestination("site-behavior-link")
                app.buttons["defaults-link"].tap()
                XCTAssertTrue(app.buttons["defaults-trigger"].waitForExistence(timeout: 10))
                setSwitch("defaults-password", on: true)
                XCTAssertTrue(app.staticTexts["reload-needed"].waitForNonExistence(timeout: 12), "Captures must not include the reminder")
                let length = app.steppers["defaults-length"]
                for _ in 0 ..< 4 {
                    if length.isHittable { break }
                    app.swipeUp()
                }
                XCTAssertTrue(length.isHittable)
                XCTAssertEqual(length.value as? String, "32")
                capture(prefix + "-04-password")
                launch(language, appearance: appearance)
                tapTab("tab-settings", fallback: language == "ja" ? "設定" : "Settings")
                openSettingsDestination("about-link")
                let version = app.staticTexts["app-version"]
                XCTAssertTrue(version.waitForExistence(timeout: 10))
                XCTAssertEqual(version.label, expectedVersion)
                launch(language, appearance: appearance)
                openGuideFromSettings(language)
                XCTAssertTrue(app.buttons["guide-close"].waitForExistence(timeout: 10))
                if theme == "dark" { assertDarkBackground() } else { assertLightBackground() }
                app.buttons["guide-close"].tap()
            }
        }
    }
}
