import UIKit
import XCTest

extension NativeHostFlowTests {
    func testWhitelistErrorRecoveryAndPasswordClassLock() {
        continueAfterFailure = false
        defer { app.terminate() }
        resetPolicyOnTeardown()
        launch("en")
        assertWhitelistRecoversFromRejectedInput()
        assertPasswordClassLock()
    }

    private func assertWhitelistRecoversFromRejectedInput() {
        let first = "https://recover-a.example.org"
        let second = "https://recover-b.example.org"
        let origin = app.textFields["excluded-origin"]
        let anyInputError = app.descendants(matching: .any)["native-input-error"].firstMatch
        tapTab("tab-whitelist", fallback: "Excluded sites")
        openExcludedEditor()
        origin.tap()
        origin.typeText("http://not-https.example.org")
        app.buttons["excluded-save"].tap()
        XCTAssertTrue(message("native-input-error", containing: "Enter a valid public HTTPS URL.").waitForExistence(timeout: 5))
        XCTAssertTrue(origin.exists, "A refused URL must keep the editor open")
        capture("whitelist-invalid-input")
        app.buttons["editor-cancel"].tap()
        XCTAssertTrue(origin.waitForNonExistence(timeout: 5))
        assertWhitelistStaysEditable()

        openExcludedEditor()
        XCTAssertFalse(anyInputError.exists, "A reopened editor must not show the previous error")
        origin.tap()
        origin.typeText(first)
        app.buttons["excluded-save"].tap()
        XCTAssertTrue(app.staticTexts[first].waitForExistence(timeout: 5), "A valid site must be saved without a reload")

        openExcludedEditor()
        origin.tap()
        origin.typeText("https://RECOVER-A.example.org/path")
        app.buttons["excluded-save"].tap()
        XCTAssertTrue(message("native-input-error", containing: "This site is already in the list.").waitForExistence(timeout: 5))
        XCTAssertTrue(origin.exists)
        capture("whitelist-duplicate-input")
        replaceText(in: origin, with: second)
        app.buttons["excluded-save"].tap()
        XCTAssertTrue(origin.waitForNonExistence(timeout: 5), "Correcting the URL in place must save it")
        XCTAssertTrue(app.staticTexts[second].waitForExistence(timeout: 5))
        XCTAssertEqual(app.staticTexts.matching(identifier: first).count, 1, "A duplicate must not add a second row")
        assertWhitelistStaysEditable()
        for site in [first, second] {
            swipeToDelete("excluded-delete-\(site)")
            answerDeletion("excluded-delete-confirm", naming: site)
            XCTAssertTrue(app.staticTexts[site].waitForNonExistence(timeout: 5))
        }
    }

    private func openExcludedEditor() {
        let add = app.buttons["excluded-add"]
        XCTAssertTrue(add.waitForExistence(timeout: 10))
        add.tap()
        XCTAssertTrue(app.textFields["excluded-origin"].waitForExistence(timeout: 5))
    }

    private func assertWhitelistStaysEditable() {
        XCTAssertTrue(app.buttons["excluded-add"].isEnabled)
        XCTAssertTrue(app.staticTexts["excluded-footer"].exists, "The list must stay visible")
        XCTAssertFalse(app.descendants(matching: .any)["native-error"].firstMatch.exists)
        XCTAssertFalse(app.buttons["native-reload"].exists, "Refused input must not require a reload")
    }

    private func assertPasswordClassLock() {
        let classes = ["digits", "lowercase", "uppercase", "symbols"]
        tapTab("tab-settings", fallback: "Settings")
        openSettingsDestination("site-behavior-link")
        let defaults = app.buttons["defaults-link"].firstMatch
        XCTAssertTrue(defaults.waitForExistence(timeout: 5))
        defaults.tap()
        let bar = app.navigationBars["Default behavior"]
        revealAndSet("defaults-password", on: true, under: bar)
        for name in classes { revealAndSet("defaults-\(name)", on: true, under: bar) }
        for name in classes.dropLast() { revealAndSet("defaults-\(name)", on: false, under: bar) }
        XCTAssertFalse(app.switches["defaults-symbols"].isEnabled, "The last password class must be locked on")
        XCTAssertEqual(app.switches["defaults-symbols"].value as? String, "1")
        capture("defaults-last-class-locked")
        for name in classes.dropLast() { revealAndSet("defaults-\(name)", on: true, under: bar) }
        XCTAssertTrue(app.switches["defaults-symbols"].isEnabled)
        bar.buttons["Site behavior"].tap()

        let add = app.buttons["site-add"]
        XCTAssertTrue(add.waitForExistence(timeout: 5))
        add.tap()
        let origin = app.textFields["site-origin"]
        XCTAssertTrue(origin.waitForExistence(timeout: 5))
        origin.tap()
        origin.typeText("https://pwlock.example.org\n") // Return closes the keyboard that covers the switches.
        let save = app.buttons["site-save"]
        XCTAssertTrue(save.isEnabled, "Only the password classes may block saving below")
        let sheet = app.navigationBars.containing(.button, identifier: "editor-cancel").firstMatch
        revealAndSet("site-password", on: true, under: sheet)
        for name in classes { revealAndSet("site-\(name)", on: false, under: sheet) }
        let footer = app.staticTexts["site-password-footer"]
        reveal(footer, under: sheet)
        XCTAssertEqual(footer.label, "Turn on at least one type.")
        XCTAssertTrue(save.exists)
        XCTAssertFalse(save.isEnabled, "A site without a password class must not be saved")
        capture("site-no-password-class")
        revealAndSet("site-password", on: false, under: sheet, searchingUp: true)
        XCTAssertTrue(footer.waitForNonExistence(timeout: 5), "Turning passwords off collapses the policy")
        XCTAssertTrue(save.isEnabled, "Hidden password classes must not block saving")
        revealAndSet("site-password", on: true, under: sheet, searchingUp: true)
        XCTAssertFalse(save.isEnabled)
        revealAndSet("site-symbols", on: true, under: sheet)
        XCTAssertTrue(save.isEnabled)
        app.buttons["editor-cancel"].tap()
        XCTAssertTrue(save.waitForNonExistence(timeout: 5))
        XCTAssertFalse(app.buttons["site-row-https://pwlock.example.org"].exists)
    }

    func testAccessibilityXXXLWalkAcrossSettings() {
        continueAfterFailure = false
        defer { app.terminate() }
        #if IFAKERX_HME_PUBLIC || (DEBUG && IFAKERX_HME_EXPERIMENT)
        restoreHmeSettingOnTeardown()
        #endif
        for language in ["ja", "en"] {
            walkLargeTextWhitelist(language)
            walkLargeTextDefaults(language)
            #if IFAKERX_HME_PUBLIC || (DEBUG && IFAKERX_HME_EXPERIMENT)
            walkLargeTextHme(language)
            #endif
            walkLargeTextKeyboardSettings(language)
        }
    }

    private func walkLargeTextWhitelist(_ language: String) {
        launch(language, largeText: true)
        tapTab("tab-whitelist", fallback: language == "ja" ? "除外サイト" : "Excluded sites")
        let add = app.buttons["excluded-add"]
        XCTAssertTrue(add.waitForExistence(timeout: 10))
        XCTAssertTrue(add.isHittable)
        reveal(app.staticTexts["excluded-footer"], under: app.navigationBars[language == "ja" ? "除外サイト" : "Excluded sites"])
        XCTAssertGreaterThan(app.staticTexts["excluded-footer"].frame.height, 44, "The accessibility category must affect rendered text")
        capture("large-text-whitelist-\(language)")
        add.tap()
        let origin = app.textFields["excluded-origin"]
        XCTAssertTrue(origin.waitForExistence(timeout: 5))
        XCTAssertTrue(origin.isHittable)
        XCTAssertTrue(app.buttons["excluded-save"].exists)
        XCTAssertFalse(app.buttons["excluded-save"].isEnabled, "An empty URL must not be saved")
        origin.tap()
        origin.typeText("https://large.example.org")
        XCTAssertTrue(app.buttons["excluded-save"].isEnabled)
        XCTAssertTrue(app.buttons["excluded-save"].isHittable)
        capture("large-text-whitelist-editor-\(language)")
        XCTAssertTrue(app.buttons["editor-cancel"].isHittable)
        app.buttons["editor-cancel"].tap()
        XCTAssertTrue(origin.waitForNonExistence(timeout: 5))
    }

    private func walkLargeTextDefaults(_ language: String) {
        openLargeTextSettings("site-behavior-link", language)
        let link = settingsRow("defaults-link")
        reveal(link, under: app.navigationBars[language == "ja" ? "動作設定" : "Site behavior"])
        link.tap()
        let bar = app.navigationBars[language == "ja" ? "既定の動作" : "Default behavior"]
        for control in [app.buttons["defaults-trigger"], app.buttons["defaults-mode"], app.switches["defaults-phone"]] {
            reveal(control.firstMatch, under: bar)
        }
        revealAndSet("defaults-password", on: true, under: bar, searchingUp: true)
        reveal(app.buttons["defaults-length-Increment"], under: bar)
        XCTAssertTrue(app.steppers["defaults-length"].exists)
        capture("large-text-defaults-\(language)")
        revealAndSet("defaults-password", on: false, under: bar, searchingUp: true)
        bar.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(bar.waitForNonExistence(timeout: 5))
        XCTAssertTrue(settingsRow("defaults-link").waitForExistence(timeout: 5))
    }

    #if IFAKERX_HME_PUBLIC || (DEBUG && IFAKERX_HME_EXPERIMENT)
    private func walkLargeTextHme(_ language: String) {
        openLargeTextSettings("hme-settings-link", language)
        let bar = app.navigationBars[language == "ja" ? "メールを非公開" : "Hide My Email"]
        revealAndSet("hme-enabled", on: true, under: bar)
        reveal(app.buttons["hme-setup-address"], under: bar)
        openHmeSetup()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
        scrollSetup(to: app.buttons["hme-retry"])
        for identifier in ["hme-cancel", "hme-use"] {
            XCTAssertTrue(app.navigationBars.buttons[identifier].exists, "\(identifier) must stay in the navigation bar")
        }
        XCTAssertFalse(app.buttons["hme-use"].isEnabled)
        XCTAssertTrue(app.buttons["hme-cancel"].isHittable)
        capture("large-text-hme-setup-\(language)")
        app.buttons["hme-cancel"].tap()
        XCTAssertTrue(app.buttons["hme-cancel"].waitForNonExistence(timeout: 5))
        let exclude = app.buttons["hme-excluded-add"]
        reveal(exclude, under: bar)
        XCTAssertTrue(exclude.isEnabled)
        capture("large-text-hme-sites-\(language)")
        exclude.tap()
        XCTAssertTrue(app.textFields["hme-excluded-origin"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.textFields["hme-excluded-origin"].isHittable)
        XCTAssertTrue(app.buttons["hme-excluded-save"].exists)
        XCTAssertTrue(app.buttons["hme-excluded-cancel"].isHittable)
        app.buttons["hme-excluded-cancel"].tap()
        XCTAssertTrue(app.textFields["hme-excluded-origin"].waitForNonExistence(timeout: 5))
        revealAndSet("hme-enabled", on: false, under: bar, searchingUp: true)
    }
    #endif

    /// Only builds that embed the keyboard have this destination.
    private func walkLargeTextKeyboardSettings(_ language: String) {
        launch(language, largeText: true)
        tapTab("tab-settings", fallback: language == "ja" ? "設定" : "Settings")
        revealSidebarIfNeeded()
        let link = settingsRow("keyboard-settings-link")
        guard scrollTo(link, under: settingsBar(language), orReach: app.buttons["native-reset"]) else {
            XCTAssertFalse(link.exists, "The keyboard row exists but cannot be reached")
            note("large-text-keyboard-\(language)", "This build has no keyboard settings; the step did not run.")
            return
        }
        link.tap()
        XCTAssertTrue(app.descendants(matching: .any)["keyboard-settings-detail"].firstMatch.waitForExistence(timeout: 5))
        reveal(app.buttons["keyboard-open-settings"], under: app.navigationBars[language == "ja" ? "キーボード" : "Keyboard"])
        capture("large-text-keyboard-\(language)")
    }

    private func openLargeTextSettings(_ identifier: String, _ language: String) {
        launch(language, largeText: true)
        tapTab("tab-settings", fallback: language == "ja" ? "設定" : "Settings")
        revealSidebarIfNeeded()
        reveal(settingsRow(identifier), under: settingsBar(language))
        openSettingsDestination(identifier)
    }

    func settingsBar(_ language: String) -> XCUIElement { app.navigationBars[language == "ja" ? "設定" : "Settings"] }

    func note(_ name: String, _ text: String) {
        let attachment = XCTAttachment(string: text)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    func message(_ identifier: String, containing text: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "identifier == %@ AND label CONTAINS %@", identifier, text)).firstMatch
    }

    func replaceText(in field: XCUIElement, with text: String) {
        let current = field.value as? String ?? ""
        // The insertion point stays after the typed text while the field is focused; a tap could move it.
        if !NSPredicate(format: "hasKeyboardFocus == true").evaluate(with: field) {
            field.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5)).tap()
        }
        field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: current.count) + text)
        XCTAssertEqual(field.value as? String, text)
    }

    /// Scrolls the content under `bar` in short drags, because a swipe can pass a row. Stops early when `end` is reached first.
    func scrollTo(_ element: XCUIElement, under bar: XCUIElement, searchingUp: Bool = false, orReach end: XCUIElement? = nil) -> Bool {
        guard bar.waitForExistence(timeout: 10) else { return false }
        for _ in 0 ..< 30 {
            if element.exists && element.isHittable { return true }
            if let end, end.exists, end.isHittable { return false }
            let frame = bar.frame
            let up = element.exists ? element.frame.midY < frame.maxY : searchingUp
            // The margin beside the rows, above any keyboard and inside a short iPad sheet.
            let start = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: frame.minX + 12, dy: frame.maxY + (up ? 20 : 260)))
            start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: up ? 240 : -240)))
        }
        return element.exists && element.isHittable
    }

    func reveal(_ element: XCUIElement, under bar: XCUIElement, searchingUp: Bool = false) {
        XCTAssertTrue(scrollTo(element, under: bar, searchingUp: searchingUp), "The content must scroll to \(element)")
    }

    func revealAndSet(_ identifier: String, on: Bool, under bar: XCUIElement, searchingUp: Bool = false) {
        reveal(app.switches[identifier].firstMatch, under: bar, searchingUp: searchingUp)
        setSwitch(identifier, on: on)
    }

    /// Registered before the first change, so a test that fails midway cannot leave sites or defaults for the next one.
    private func resetPolicyOnTeardown() {
        addTeardownBlock { [self] in
            continueAfterFailure = true
            launch("en")
            tapTab("tab-settings", fallback: "Settings")
            revealSidebarIfNeeded()
            let reset = app.buttons["native-reset"]
            let alert = app.alerts["Reset app settings?"]
            if scrollTo(reset, under: settingsBar("en")) { reset.tap() }
            let shown = alert.waitForExistence(timeout: 5)
            if shown { alert.buttons["Reset"].tap() }
            XCTAssertTrue(shown && alert.waitForNonExistence(timeout: 5), "Cleanup could not reset the settings; later tests may see test sites")
            app.terminate()
        }
    }
}
