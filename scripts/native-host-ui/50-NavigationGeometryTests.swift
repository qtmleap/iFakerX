import XCTest
import UIKit

extension NativeHostFlowTests {
    func testSettingsNavigationBarGeometry() {
        continueAfterFailure = false
        defer { app.terminate(); XCUIDevice.shared.orientation = .portrait }
        for orientation in isPad ? [UIDeviceOrientation.portrait, .landscapeLeft] : [.portrait] {
            XCUIDevice.shared.orientation = orientation
            launch()
            activateIfNeeded()
            tapTab("tab-settings", fallback: "Settings")
            openSettingsDestination("site-behavior-link")
            let defaults = settingsRow("defaults-link")
            XCTAssertTrue(defaults.waitForExistence(timeout: 5))
            let rootBar = app.navigationBars["Site behavior"].frame
            let rootCell = app.cells.containing(.any, identifier: "defaults-link").firstMatch
            XCTAssertTrue(rootCell.exists)
            XCTAssertGreaterThanOrEqual(rootCell.frame.minY, rootBar.maxY, "Content starts below the bar")
            let sidebar = app.navigationBars["Settings"]
            let sidebarFrame = isPad ? sidebar.frame : .zero
            let sidebarRow = app.cells.containing(.any, identifier: "site-behavior-link").firstMatch
            if isPad {
                XCTAssertTrue(sidebarRow.exists)
                XCTAssertGreaterThan(sidebarRow.frame.height, 0)
            }
            let sidebarStart = isPad ? sidebarRow.frame.minY : 0
            capture("settings-root-\(orientation.rawValue)")
            defaults.tap()
            XCTAssertTrue(app.buttons["defaults-trigger"].waitForExistence(timeout: 5))
            let pushedBar = app.navigationBars["Default behavior"].frame
            let firstCell = app.cells.containing(.any, identifier: "defaults-trigger").firstMatch
            XCTAssertTrue(firstCell.exists)
            XCTAssertGreaterThan(firstCell.frame.height, 0)
            XCTAssertEqual(rootBar.minY, pushedBar.minY, accuracy: 1)
            XCTAssertGreaterThanOrEqual(firstCell.frame.minY, pushedBar.maxY, "Content starts below the bar")
            if isPad {
                XCTAssertEqual(sidebar.frame, sidebarFrame)
                XCTAssertEqual(sidebarRow.frame.minY, sidebarStart, accuracy: 1)
            }
            XCTAssertFalse(app.buttons["defaults-save"].exists)
            capture("settings-pushed-\(orientation.rawValue)")
            let back = app.navigationBars["Default behavior"].buttons["Site behavior"]
            XCTAssertTrue(back.exists)
            back.tap()
            XCTAssertTrue(defaults.waitForExistence(timeout: 5))
            XCTAssertEqual(rootBar, app.navigationBars["Site behavior"].frame)
            defaults.tap()
            XCTAssertTrue(app.buttons["defaults-trigger"].waitForExistence(timeout: 5))
            XCTAssertEqual(pushedBar, app.navigationBars["Default behavior"].frame)
            if isPad {
                openSettingsDestination("about-link")
                XCTAssertTrue(app.staticTexts["app-version"].waitForExistence(timeout: 5))
                openSettingsDestination("site-behavior-link")
                XCTAssertTrue(defaults.waitForExistence(timeout: 5))
                XCTAssertFalse(app.buttons["defaults-trigger"].exists)
                XCTAssertEqual(rootBar, app.navigationBars["Site behavior"].frame)
            }
        }
    }
}
