import XCTest
import UIKit

extension NativeHostFlowTests {
    /// The simulator decides which status Safari reports, so each run attaches the branch it checked.
    func testGuideFailedFallbackBehavior() {
        continueAfterFailure = false
        defer { app.terminate() }
        for language in ["en", "ja"] {
            launch(language, guide: true)
            let next = app.buttons["guide-next"]
            let skip = app.buttons["guide-skip-fallback"]
            XCTAssertTrue(next.waitForExistence(timeout: 20))
            XCTAssertFalse(skip.exists, "The introduction must not offer the fallback")
            let intro = next.frame
            next.tap()
            let status = app.staticTexts["guide-extension-status"]
            let manual = app.switches["guide-manual-enabled"]
            let settled = expectation(for: NSPredicate { _, _ in
                manual.exists || status.exists && status.label != (language == "ja" ? "確認中" : "Checking extension")
            }, evaluatedWith: app)
            wait(for: [settled], timeout: 15)
            let skippable = language == "ja" ? ["機能拡張はオフ", "状態を確認できません"] : ["Extension is off", "Extension status unavailable"]
            let offered = !manual.exists && skippable.contains(status.label)
            note("guide-fallback-branch-\(language)", "offered=\(offered) status=\(manual.exists ? "manual" : status.label)")
            guard offered else {
                XCTAssertFalse(skip.exists, "Only a disabled extension or a failed status check may offer to set up later")
                continue
            }
            XCTAssertTrue(skip.waitForExistence(timeout: 5))
            XCTAssertTrue(skip.isHittable)
            XCTAssertEqual(skip.label, language == "ja" ? "あとで設定" : "Set up later")
            XCTAssertFalse(next.isEnabled, "Setting up later must not enable the regular path")
            XCTAssertEqual(next.frame, intro, "The fallback must not move the primary action")
            capture("guide-fallback-\(language)")
            skip.tap()
            assertGuideDismissed()
            XCTAssertTrue(app.staticTexts["extension-status"].waitForExistence(timeout: 10))
            launch(language, guide: nil)
            XCTAssertTrue(app.staticTexts["extension-status"].waitForExistence(timeout: 10), "Skipping must complete the guide for later launches")
            XCTAssertFalse(next.exists)
        }
    }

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
        reveal(firstRow, under: hmeBar)
        firstRow.tap()
        assertSelectedHmeAlias(first)
        XCTAssertTrue(firstRow.isSelected)
        XCTAssertFalse(secondRow.isSelected)

        openHmeSettings("en")
        assertSelectedHmeAlias(first)
        XCTAssertTrue(secondRow.exists, "Both addresses must survive a relaunch")
        let delete = app.buttons["hme-alias-delete-\(second)"]
        reveal(delete, under: hmeBar)
        delete.tap()
        answerDeletion("hme-alias-delete-confirm", naming: second, cancel: true)
        XCTAssertTrue(secondRow.exists, "Cancelling must keep the address")
        delete.tap()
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
        let selected = app.staticTexts["hme-selected-address"]
        reveal(selected, under: hmeBar, searchingUp: true)
        let changed = expectation(for: NSPredicate(format: "label == %@", address), evaluatedWith: selected)
        wait(for: [changed], timeout: 5)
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
        let delete = app.buttons["hme-excluded-delete-\(site)"]
        reveal(delete, under: hmeBar)
        XCTAssertTrue(app.staticTexts[site].exists, "The excluded site must survive a relaunch")
        capture("hme-excluded-persisted")
        delete.tap()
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
                let delete = app.buttons[identifier]
                let end = app.buttons["hme-excluded-add"]
                if scrollTo(delete, under: hmeBar, orReach: end) {
                    delete.tap()
                    answerDeletion(identifier.hasPrefix("hme-alias-") ? "hme-alias-delete-confirm" : "hme-excluded-delete-confirm")
                } else { XCTAssertTrue(end.exists, "Cleanup could not search the whole list for \(identifier)") }
                XCTAssertTrue(delete.waitForNonExistence(timeout: 5), "Cleanup could not remove \(identifier)")
            }
            app.terminate()
        }
    }
    #endif
}
