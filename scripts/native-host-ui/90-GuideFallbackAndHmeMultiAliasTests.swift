import UIKit
import XCTest

extension NativeHostFlowTests {
    /// Setting up later is always offered on first run, and never presents the extension as enabled.
    func testGuideCanAlwaysBeDeferredWithoutClaimingActivation() {
        continueAfterFailure = false
        defer { app.terminate() }
        for language in ["en", "ja"] {
            launch(language, guide: true)
            let later = app.buttons["guide-later"]
            XCTAssertTrue(app.buttons["guide-next"].waitForExistence(timeout: 20))
            waitForGuidePage(1)
            XCTAssertTrue(later.isHittable)
            XCTAssertEqual(later.label, language == "ja" ? "あとで" : "Later")
            app.swipeLeft()
            waitForGuidePage(2)
            XCTAssertTrue(later.isHittable)
            assertGuideSetupState(language)
            let status = app.staticTexts["guide-extension-status"]
            let observed = status.exists ? status.label : "unobservable"
            note("guide-later-status-\(language)", observed)
            let enabled = observed == (language == "ja" ? "機能拡張はオン" : "Extension is on")
            capture("guide-later-\(language)")
            later.tap()
            assertGuideDismissed()
            let home = app.staticTexts["extension-status"]
            XCTAssertTrue(home.waitForExistence(timeout: 10))
            if !enabled { XCTAssertNotEqual(home.label, language == "ja" ? "有効" : "Enabled", "Deferring must not claim activation") }
            launch(language, guide: nil)
            XCTAssertTrue(app.staticTexts["extension-status"].waitForExistence(timeout: 10), "Deferring must persist for later launches")
            XCTAssertFalse(app.buttons["guide-next"].exists)
        }
    }

    #if DEBUG
    func testStoreErrorBannerAndReloadRecovery() {
        continueAfterFailure = false
        defer { app.terminate(); app.launchArguments = [] }
        launch("en", debugArguments: ["-IFakerXDebugInitialStoreError"])
        let error = message("native-error", containing: "Shared settings could not be read or saved.")
        let status = app.staticTexts["extension-status"]
        XCTAssertTrue(error.waitForExistence(timeout: 10))
        // Home shows the store error only after Safari has answered.
        XCTAssertTrue(app.buttons["home-reload-settings"].waitForExistence(timeout: 15))
        XCTAssertEqual(status.label, "Reload settings to verify", "Home must not claim a Safari state over unread settings")
        capture("store-error-home")

        tapTab("tab-whitelist", fallback: "Excluded sites")
        let reload = app.buttons["native-reload"]
        let add = app.buttons["excluded-add"]
        XCTAssertTrue(reload.waitForExistence(timeout: 5))
        XCTAssertTrue(error.exists)
        XCTAssertFalse(add.exists, "Unread settings must not be editable")
        capture("store-error-whitelist")
        reload.tap()
        XCTAssertTrue(error.waitForNonExistence(timeout: 10), "Reloading must read the real store")
        XCTAssertTrue(reload.waitForNonExistence(timeout: 5))
        XCTAssertTrue(add.waitForExistence(timeout: 5))
        XCTAssertTrue(add.isEnabled)
        add.tap()
        XCTAssertTrue(app.textFields["excluded-origin"].waitForExistence(timeout: 5), "Recovered settings must be editable")
        app.buttons["editor-cancel"].tap()
        capture("store-error-recovered")
    }

    func testSafariExtensionStatusTransitions() {
        continueAfterFailure = false
        defer { app.terminate(); app.launchArguments = [] }
        launch("en", debugArguments: ["-IFakerXDebugExtensionStatus", "disabled,enabled"])
        let openSettings = if #available(iOS 26.2, *) { "Open Safari Settings" } else { "View setup steps" }
        assertHomeExtensionStatus("Extension is off", detail: "Turn it on in Safari", action: openSettings)
        capture("home-extension-disabled")

        XCUIDevice.shared.press(.home)
        let left = XCTNSPredicateExpectation(predicate: NSPredicate { [app] _, _ in
            app.state == .runningBackground || app.state == .runningBackgroundSuspended
        }, object: nil)
        wait(for: [left], timeout: 10)
        app.activate()
        assertHomeExtensionStatus("Enabled", detail: "Check website access", action: "Check Safari Settings")
        capture("home-extension-enabled")
    }

    private func assertHomeExtensionStatus(_ title: String, detail: String, action: String) {
        let status = app.staticTexts["extension-status"]
        let shown = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == true AND label == %@", title), object: status)
        wait(for: [shown], timeout: 15)
        XCTAssertEqual(app.staticTexts["home-status-detail"].label, detail)
        let button = app.buttons["home-safari-settings"]
        XCTAssertTrue(button.waitForExistence(timeout: 5))
        XCTAssertEqual(button.label, action)
    }

    private func launch(_ language: String, debugArguments: [String]) {
        launch(language)
        app.terminate()
        app.launchArguments += debugArguments
        app.launch()
    }
    #endif

    #if IFAKERX_HME_PUBLIC || (DEBUG && IFAKERX_HME_EXPERIMENT)
    func testHmeMultiAliasAndPerSiteExclusions() {
        continueAfterFailure = false
        defer { app.terminate() }
        let suffix = UUID().uuidString.prefix(8).lowercased()
        let first = "ui-a-\(suffix)@icloud.com"
        let second = "ui-b-\(suffix)@icloud.com"
        let site = "https://bank.example.org"
        restoreHmeSettingOnTeardown()
        removeHmeEntriesOnTeardown(["hme-alias-delete-\(first)", "hme-alias-delete-\(second)", "hme-excluded-delete-\(site)"])
        openHmeSettings("en")
        setSwitch("hme-enabled", on: true)
        assertHmeAliasSelection(first, second)
        assertHmeSiteExclusion(site)
    }

    private var hmeBar: XCUIElement { app.navigationBars["Hide My Email"].firstMatch }

    private func assertHmeAliasSelection(_ first: String, _ second: String) {
        let firstRow = app.buttons["hme-alias-select-\(first)"]
        let secondRow = app.buttons["hme-alias-select-\(second)"]
        addHmeAlias(first)
        assertSelectedHmeAlias(first)
        addHmeAlias(second)
        assertSelectedHmeAlias(second)
        XCTAssertTrue(firstRow.exists, "Adding an address must keep the earlier one")
        XCTAssertTrue(secondRow.isSelected)
        XCTAssertFalse(firstRow.isSelected)
        capture("hme-two-aliases")
        reveal(firstRow, under: hmeBar, searchingUp: true)
        firstRow.tap()
        assertSelectedHmeAlias(first)
        XCTAssertTrue(firstRow.isSelected)
        XCTAssertFalse(secondRow.isSelected)

        openHmeSettings("en")
        assertSelectedHmeAlias(first)
        XCTAssertTrue(secondRow.exists, "Both addresses must survive a relaunch")
        reveal(secondRow, under: hmeBar)
        swipeToDelete("hme-alias-delete-\(second)")
        answerDeletion("hme-alias-delete-confirm", naming: second, cancel: true)
        XCTAssertTrue(secondRow.waitForExistence(timeout: 5), "Cancelling must keep the address")
        swipeToDelete("hme-alias-delete-\(second)")
        answerDeletion("hme-alias-delete-confirm", naming: second)
        XCTAssertTrue(secondRow.waitForNonExistence(timeout: 5))
        XCTAssertTrue(firstRow.exists)
        assertSelectedHmeAlias(first)
    }

    private func addHmeAlias(_ address: String) {
        reveal(app.buttons["hme-setup-address"], under: hmeBar)
        openHmeSetup()
        enterHmeCandidate(address)
        app.buttons["hme-use"].tap()
        let alert = app.alerts["Use this address for sign-ups?"]
        XCTAssertTrue(alert.waitForExistence(timeout: 5))
        hmeConfirmButton(in: alert).tap()
        XCTAssertTrue(app.buttons["hme-cancel"].waitForNonExistence(timeout: 5), "Saving must close the sheet")
    }

    private func assertSelectedHmeAlias(_ address: String) {
        let row = app.buttons["hme-alias-select-\(address)"]
        reveal(row, under: hmeBar, searchingUp: true)
        let selected = expectation(for: NSPredicate(format: "selected == true"), evaluatedWith: row)
        wait(for: [selected], timeout: 5)
    }

    private func assertHmeSiteExclusion(_ site: String) {
        let add = app.buttons["hme-excluded-add"]
        let origin = app.textFields["hme-excluded-origin"]
        let save = app.buttons["hme-excluded-save"]
        let anyInputError = app.descendants(matching: .any)["hme-excluded-input-error"].firstMatch
        reveal(add, under: hmeBar)
        add.tap()
        XCTAssertTrue(origin.waitForExistence(timeout: 5))
        XCTAssertFalse(anyInputError.exists)
        origin.tap()
        origin.typeText("http://bad.example.org")
        save.tap()
        XCTAssertTrue(message("hme-excluded-input-error", containing: "Enter the URL of a public HTTPS site.").waitForExistence(timeout: 5))
        XCTAssertTrue(origin.exists, "A refused URL must keep the sheet open")
        capture("hme-excluded-invalid")
        replaceText(in: origin, with: site + "/login")
        XCTAssertTrue(anyInputError.waitForNonExistence(timeout: 5), "Editing the URL must clear the error")
        save.tap()
        XCTAssertTrue(origin.waitForNonExistence(timeout: 5))
        reveal(app.staticTexts[site], under: hmeBar)
        XCTAssertFalse(app.staticTexts["http://bad.example.org"].exists)
        XCTAssertFalse(app.descendants(matching: .any)["hme-excluded-error"].firstMatch.exists)

        openHmeSettings("en")
        reveal(app.staticTexts[site], under: hmeBar)
        XCTAssertTrue(app.staticTexts[site].exists, "The excluded site must survive a relaunch")
        capture("hme-excluded-persisted")
        swipeToDelete("hme-excluded-delete-\(site)")
        answerDeletion("hme-excluded-delete-confirm", naming: site)
        XCTAssertTrue(app.staticTexts[site].waitForNonExistence(timeout: 5))
        XCTAssertTrue(add.isEnabled)
    }

    /// Registered after `restoreHmeSettingOnTeardown()`, so it runs first. Deleting works whether the feature is on or off.
    func removeHmeEntriesOnTeardown(_ identifiers: [String]) {
        addTeardownBlock { [self] in
            continueAfterFailure = true
            for identifier in identifiers {
                openHmeSettings("en") // Relaunching discards leftover sheets and starts every search at the top.
                let row = deletionRow(identifier)
                let end = app.buttons["hme-excluded-add"]
                if scrollTo(row, under: hmeBar, orReach: end) {
                    swipeToDelete(identifier)
                    answerDeletion(identifier.hasPrefix("hme-alias-") ? "hme-alias-delete-confirm" : "hme-excluded-delete-confirm")
                } else { XCTAssertTrue(end.exists, "Cleanup could not search the whole list for \(identifier)") }
                XCTAssertTrue(row.waitForNonExistence(timeout: 5), "Cleanup could not remove \(identifier)")
            }
            app.terminate()
        }
    }
    #endif
}
