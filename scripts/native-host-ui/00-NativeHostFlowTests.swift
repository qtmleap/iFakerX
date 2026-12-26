import XCTest
import UIKit

final class NativeHostFlowTests: XCTestCase {
    let app = XCUIApplication(bundleIdentifier: "jp.qleap.ifakerx")

    func launch(_ language: String = "en", guide: Bool? = false, largeText: Bool = false, appearance: String? = "ライト") {
        app.terminate()
        app.launchArguments = ["-AppleLanguages", "(\(language))", "-AppleLocale", language == "ja" ? "ja_JP" : "en_US"]
        if let appearance { app.launchArguments += ["-hostAppearance", appearance] }
        if let guide { app.launchArguments += ["-hostGuideCompleted", guide ? "NO" : "YES"] }
        if largeText { app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"] }
        app.launch()
    }

    /// "version (build)" of the app under test. The project generator copies both settings onto this test bundle.
    func expectedAppVersion() throws -> String {
        let info = Bundle(for: NativeHostFlowTests.self).infoDictionary ?? [:]
        let version = try XCTUnwrap(info["CFBundleShortVersionString"] as? String, "The test bundle must carry the app version")
        let build = try XCTUnwrap(info["CFBundleVersion"] as? String, "The test bundle must carry the app build")
        return "\(version) (\(build))"
    }

    func capture(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    func backgroundLuminance() -> Double {
        let screenshot = app.screenshot().image.cgImage!
        let sample = screenshot.cropping(to: CGRect(x: 12, y: screenshot.height / 2, width: 1, height: 1))!
        var pixel = [UInt8](repeating: 0, count: 4)
        pixel.withUnsafeMutableBytes { bytes in
            let context = CGContext(data: bytes.baseAddress, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                                    space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
            context.draw(sample, in: CGRect(x: 0, y: 0, width: 1, height: 1))
        }
        return (Double(pixel[0]) + Double(pixel[1]) + Double(pixel[2])) / 765
    }

    func assertDarkBackground() {
        let dark = expectation(for: NSPredicate { [self] _, _ in backgroundLuminance() < 0.25 }, evaluatedWith: app)
        wait(for: [dark], timeout: 5)
    }

    func assertLightBackground() {
        let light = expectation(for: NSPredicate { [self] _, _ in backgroundLuminance() > 0.75 }, evaluatedWith: app)
        wait(for: [light], timeout: 5)
    }

    func assertAppearanceValue(_ value: String) {
        let selected = expectation(for: NSPredicate { [self] _, _ in
            let picker = settingsRow("appearance-picker")
            return picker.label.contains(value) || (picker.value as? String)?.contains(value) == true
        }, evaluatedWith: app)
        wait(for: [selected], timeout: 5)
    }

    func tapTab(_ identifier: String, fallback: String) {
        let identified = app.buttons[identifier].firstMatch
        let tab = identified.exists ? identified : app.tabBars.buttons[fallback].firstMatch
        XCTAssertTrue(tab.waitForExistence(timeout: 5))
        XCTAssertTrue(tab.isHittable)
        tab.tap()
    }

    var isPad: Bool { UIDevice.current.userInterfaceIdiom == .pad }

    func settingsRow(_ identifier: String) -> XCUIElement {
        let button = app.buttons[identifier].firstMatch
        if button.exists { return button }
        let identifiedCell = app.cells[identifier].firstMatch
        if identifiedCell.exists { return identifiedCell }
        let cell = app.cells.containing(.any, identifier: identifier).firstMatch
        if cell.exists { return cell }
        return app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }

    func visibleSettingsRow(_ identifier: String) -> XCUIElement {
        revealSidebarIfNeeded()
        if isPad {
            let sidebar = app.descendants(matching: .any).matching(identifier: "settings-sidebar").firstMatch
            for _ in 0..<6 {
                let row = settingsRow(identifier)
                if row.isHittable { break }
                guard sidebar.isHittable else { break }
                if row.exists && row.frame.midY < sidebar.frame.midY { sidebar.swipeDown() }
                else if !row.exists && identifier == "site-behavior-link" { sidebar.swipeDown() }
                else { sidebar.swipeUp() }
            }
        }
        let row = settingsRow(identifier)
        XCTAssertTrue(row.waitForExistence(timeout: 5), identifier)
        if !row.isHittable {
            let hierarchy = XCTAttachment(string: app.debugDescription)
            hierarchy.name = "settings-row-visibility-\(identifier)"
            hierarchy.lifetime = .keepAlways
            add(hierarchy)
        }
        XCTAssertTrue(row.isHittable, identifier)
        return row
    }

    func openSettingsDestination(_ identifier: String) {
        visibleSettingsRow(identifier).tap()
    }

    func openGuideFromSettings(_ language: String) {
        tapTab("tab-settings", fallback: language == "ja" ? "設定" : "Settings")
        openSettingsDestination("show-guide")
    }

    func revealSidebarIfNeeded() {
        guard isPad else { return }
        let sidebar = app.descendants(matching: .any).matching(identifier: "settings-sidebar").firstMatch
        if sidebar.isHittable { return }
        let toggle = app.navigationBars.buttons["ToggleSidebar"].firstMatch
        if toggle.exists { toggle.tap() }
    }

    func leaveSettingsDestination() {
        if isPad { return }
        app.navigationBars.buttons.element(boundBy: 0).tap()
    }

    func setSwitch(_ identifier: String, on: Bool) {
        let container = app.switches[identifier]
        XCTAssertTrue(container.waitForExistence(timeout: 5))
        let expected = on ? "1" : "0"
        if container.value as? String != expected {
            let nested = container.switches.firstMatch
            let control = nested.exists ? nested : container
            XCTAssertTrue(control.isEnabled)
            XCTAssertTrue(control.isHittable)
            control.tap()
        }
        let changed = expectation(for: NSPredicate(format: "value == %@", expected), evaluatedWith: container)
        wait(for: [changed], timeout: 5)
        XCTAssertEqual(container.value as? String, expected)
    }

    /// Confirms or cancels the open delete alert. Alerts do not always forward SwiftUI identifiers, so the label is the fallback.
    func answerDeletion(_ identifier: String, naming item: String? = nil, cancel: Bool = false) {
        let alert = app.alerts.firstMatch
        XCTAssertTrue(alert.waitForExistence(timeout: 5), "Deleting must ask first: \(identifier)")
        if let item {
            let named = alert.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", item)).firstMatch
            XCTAssertTrue(named.exists, "The alert must name \(item)")
        }
        let identified = alert.buttons[identifier].firstMatch
        let confirm = identified.exists ? identified : alert.buttons["Delete"].firstMatch
        XCTAssertTrue(confirm.exists, identifier)
        (cancel ? alert.buttons["Cancel"].firstMatch : confirm).tap()
        XCTAssertTrue(alert.waitForNonExistence(timeout: 5))
    }

    func activateIfNeeded() {
        XCTAssertTrue(app.staticTexts["home-title"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["native-activate"].exists, "No app-scope activation is required")
        XCTAssertFalse(app.switches["scope-consent"].exists)
    }

    func assertGuideFits() {
        XCTAssertEqual(app.scrollViews.allElementsBoundByIndex.filter { $0.isHittable }.count, 0, "Standard setup must fit without visible scrolling")
        let button = app.buttons["guide-next"]
        XCTAssertTrue(button.isHittable)
        XCTAssertTrue(app.windows.firstMatch.frame.contains(button.frame))
        for identifier in ["guide-title", "guide-last-text"] {
            let element = app.staticTexts[identifier]
            XCTAssertTrue(element.exists, identifier)
            XCTAssertTrue(app.windows.firstMatch.frame.contains(element.frame), identifier)
            XCTAssertLessThanOrEqual(element.frame.maxY, button.frame.minY, identifier)
        }
    }

    func assertGuideDismissed() {
        let dismissed = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: app.buttons["guide-next"])
        wait(for: [dismissed], timeout: 5)
        XCTAssertFalse(app.buttons["guide-close"].exists)
    }

    func assertAccessibleGuide() {
        let button = app.buttons["guide-next"]
        let pinned = button.frame
        let last = app.staticTexts["guide-last-text"]
        let scroll = app.scrollViews.allElementsBoundByIndex.first { $0.isHittable }
        if let scroll {
            for _ in 0..<14 {
                if last.exists && scroll.frame.contains(last.frame) { break }
                scroll.swipeUp()
            }
            XCTAssertTrue(scroll.frame.contains(last.frame), "The complete final text must be reachable")
        } else { XCTAssertTrue(app.windows.firstMatch.frame.contains(last.frame)) }
        XCTAssertEqual(button.frame, pinned, "The primary action must remain outside the scroll area")
        XCTAssertTrue(button.isHittable)
        XCTAssertTrue(app.windows.firstMatch.frame.contains(button.frame))
    }

    func rotate(_ orientation: UIDeviceOrientation) {
        XCUIDevice.shared.orientation = orientation
        let landscape = orientation == .landscapeLeft || orientation == .landscapeRight
        let settled = expectation(for: NSPredicate { [self] _, _ in
            let frame = app.windows.firstMatch.frame
            return (landscape ? frame.width > frame.height : frame.height > frame.width) && app.buttons["guide-next"].isHittable
        }, evaluatedWith: app)
        wait(for: [settled], timeout: 10)
        var previousFrames: [CGRect] = []
        var stableSamples = 0
        let stable = expectation(for: NSPredicate { [self] _, _ in
            let frames = [app.windows.firstMatch.frame, app.buttons["guide-next"].frame, app.staticTexts["guide-last-text"].frame]
            stableSamples = frames == previousFrames ? stableSamples + 1 : 0
            previousFrames = frames
            return stableSamples >= 2
        }, evaluatedWith: app)
        wait(for: [stable], timeout: 6)
    }
}
