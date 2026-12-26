import Foundation

func require(_ condition: @autoclosure () -> Bool, _ message: String) {
    if !condition() {
        FileHandle.standardError.write(Data((message + "\n").utf8))
        exit(1)
    }
}

var navigation = HostNavigation(completed: false)
require(navigation.guidePath.isEmpty, "Intro is the navigation root")
navigation.setGuidePath([.extensionSettings])
require(navigation.step == .intro, "A path setter must not skip forward")
require(navigation.step == .intro, "First launch must start at intro")
navigation.closeGuide()
require(navigation.step == .intro && !navigation.completed, "First launch must not be dismissible")
navigation.advance()
require(navigation.step == .extensionSettings, "Second page must explain Safari settings")
require(navigation.guidePath == [.extensionSettings], "Next must push a native destination")
navigation.setGuidePath([.sitePermission])
require(navigation.step == .extensionSettings, "Invalid path must not mutate state")
navigation.setGuidePath([])
require(navigation.step == .intro && !navigation.completed, "Native pop must retain initial completion state")
navigation.advance()
navigation.showGuide()
require(navigation.step == .extensionSettings && !navigation.completed, "Reopening must not reset an unfinished initial guide")
navigation.closeGuide()
require(navigation.step == .extensionSettings && !navigation.completed, "Initial settings page must not be dismissible")
navigation.back()
require(navigation.step == .intro, "Back must preserve flow")
navigation.back()
require(navigation.step == .intro, "Back on initial intro must not underflow")
navigation.advance()
navigation.advance()
require(navigation.step == .sitePermission, "Third page must explain site permissions")
require(navigation.guidePath == [.extensionSettings, .sitePermission], "Guide path must contain a valid prefix")
navigation.closeGuide()
require(navigation.step == .sitePermission && !navigation.completed, "Initial permission page must require its completion action")
navigation.advance()
require(navigation.step == nil && navigation.completed && navigation.tab == .home, "Finish must return Home")
var returning = HostNavigation(completed: navigation.completed)
require(returning.step == nil && returning.completed, "Completed launch must show Home")
returning.tab = .settings
returning.showGuide()
require(returning.step == .intro && returning.completed, "Completed users must be able to replay the guide")
returning.closeGuide()
require(returning.step == nil && returning.completed && returning.tab == .settings, "Closing a replay must retain completion and the selected tab")
let replayRelaunch = HostNavigation(completed: returning.completed)
require(replayRelaunch.step == nil && replayRelaunch.completed, "Closing a replay must not force the guide on relaunch")
returning.showGuide()
returning.back()
require(returning.step == .intro, "Back at first step must not underflow")
returning.advance()
returning.closeGuide()
returning.showGuide()
require(returning.step == .intro && returning.completed, "A dismissed replay must reopen at its first step")
require(HostExtensionStatus.enabled.title == "extension-enabled", "Enabled must not claim site permission")
require(HostExtensionStatus.disabled.title == "extension-disabled", "Disabled state must remain explicit")
require(HostExtensionStatus.unknown.title == "extension-unknown", "Old OS or unknown state must not claim enabled")
require(HostExtensionStatus.failed.title == "extension-failed", "Error must not appear enabled")
for status in [HostExtensionStatus.checking, .enabled, .disabled, .unknown, .failed] {
    require(HostGuideStep.extensionSettings.canAdvance(extensionStatus: status, canCheckState: true, manualConfirmed: true) == status.isEnabled,
        "Supported systems must require observed enabled state even after a manual acknowledgment")
    require(HostGuideStep.intro.canAdvance(extensionStatus: status, canCheckState: true, manualConfirmed: false), "Intro must remain reachable before enabling Safari")
    require(HostGuideStep.sitePermission.canAdvance(extensionStatus: status, canCheckState: true, manualConfirmed: false), "The final informational page must not acquire another gate")
}
require(!HostGuideStep.extensionSettings.canAdvance(extensionStatus: .unknown, canCheckState: false, manualConfirmed: false), "Older systems require explicit manual acknowledgment")
require(HostGuideStep.extensionSettings.canAdvance(extensionStatus: .unknown, canCheckState: false, manualConfirmed: true), "Older systems must retain a labeled manual path")
var gated = HostNavigation(completed: false)
gated.advance()
gated.advance(allowed: false)
require(gated.step == .extensionSettings && !gated.completed, "A disabled action cannot advance navigation")
gated.advance(allowed: true)
require(gated.step == .sitePermission, "Observed enabled state permits the next page")
let homeStates: [(HostExtensionStatus, String, String)] = [
    (.checking, "extension-checking", "ellipsis.circle"),
    (.enabled, "home-on", "checkmark.circle.fill"),
    (.disabled, "home-off", "power.circle"),
    (.unknown, "home-check-settings", "questionmark.circle"),
    (.failed, "home-check-settings", "questionmark.circle")
]
for (status, title, symbol) in homeStates {
    require(status.homeTitle == title, "Home must show the observed Safari state")
    require(status.homeSymbol == symbol, "Only observed enabled Safari may show a success mark")
    require(status.isEnabled == (symbol == "checkmark.circle.fill"), "Unknown, failed and checking must not appear enabled")
}
for status in [HostExtensionStatus.checking, .enabled, .disabled, .unknown, .failed] {
    let ready = HostHomeState(extensionStatus: status, settingsReady: true)
    require(ready.title == status.homeTitle && ready.symbol == status.homeSymbol && ready.isEnabled == status.isEnabled, "Readable settings must show the observed Safari state")
    let unready = HostHomeState(extensionStatus: status, settingsReady: false)
    require(!unready.isEnabled && unready.symbol != "checkmark.circle.fill", "Unreadable settings must never appear active")
    require((unready == .settingsAttention) == (status != .checking), "Unreadable settings need attention once Safari was checked")
}
require(HostHomeState.settingsAttention.title == "home-settings-attention" && HostHomeState.settingsAttention.symbol == "exclamationmark.triangle.fill", "The attention state must be distinct")
require(HostAppearance(rawValue: "bad") == nil, "Invalid appearance must not become a valid setting")
require(HostAppearance.allCases.count == 3, "System, light and dark must be selectable")
require(HostSettingsDestination.allCases == [.siteBehavior, .about], "Settings sidebar must expose only behavior and about destinations")
require(HostSettingsDestination(rawValue: "siteBehavior") == .siteBehavior && HostSettingsDestination(rawValue: "bad") == nil, "Settings destination identifiers must be stable")
var padSettings = HostNavigation(completed: true)
padSettings.tab = .settings
padSettings.showGuide()
padSettings.closeGuide()
require(padSettings.tab == .settings && padSettings.completed, "Closing a replay from the settings sidebar must keep Settings selected")
for width in [320.0, 500.0, 719.9] {
    require(!HostSettingsLayout.usesColumns(availableWidth: width, regular: true), "Narrow windows must use one stack")
}
for width in [720.0, 768.0, 1024.0, 1366.0] {
    require(HostSettingsLayout.usesColumns(availableWidth: width, regular: true), "Regular wide windows must keep two columns")
    require(!HostSettingsLayout.usesColumns(availableWidth: width, regular: false), "Compact size classes must use one stack")
}
require(!HostSettingsLayout.usesColumns(availableWidth: .infinity, regular: true), "Unresolved geometry must not request columns")
require(!HostSettingsLayout.usesColumns(availableWidth: .nan, regular: true), "Invalid geometry must not request columns")
for step in HostGuideStep.allCases {
    for status in [HostExtensionStatus.checking, .enabled, .disabled, .unknown, .failed] {
        for canCheckState in [true, false] {
            require(step.canSkipFallback(extensionStatus: status, canCheckState: canCheckState) == (step == .extensionSettings && (status == .disabled || status == .failed) && canCheckState),
                "Only an observed disabled or failed state on the settings page may offer to set up later")
            require(!step.canSkipFallback(extensionStatus: status, canCheckState: canCheckState)
                || !step.canAdvance(extensionStatus: status, canCheckState: canCheckState, manualConfirmed: true),
                "Setting up later must never enable the regular path")
        }
    }
}
var fallback = HostNavigation(completed: false)
fallback.skipGuideFallback(allowed: true)
require(fallback.step == .intro && !fallback.completed, "The fallback must not skip from the intro")
fallback.advance()
fallback.skipGuideFallback(allowed: false)
require(fallback.step == .extensionSettings && !fallback.completed, "A disallowed fallback must not mutate navigation")
fallback.skipGuideFallback(allowed: true)
require(fallback.step == nil && fallback.completed && fallback.tab == .home, "The first-run fallback must complete the guide on Home")
var linked = HostNavigation(completed: false)
linked.openSettings()
linked.advance()
linked.skipGuideFallback(allowed: true)
require(linked.step == nil && linked.completed && linked.tab == .settings, "The fallback must honor a pending Settings link")
linked.tab = .home
linked.showGuide()
linked.advance()
linked.advance()
linked.skipGuideFallback(allowed: true)
require(linked.step == .sitePermission, "The fallback must not skip from the permission page")
for tab in [HostTab.whitelist, .settings] {
    var replay = HostNavigation(completed: true)
    replay.tab = tab
    replay.showGuide()
    replay.advance()
    replay.skipGuideFallback(allowed: true)
    require(replay.step == nil && replay.completed && replay.tab == tab, "The replay fallback must close without changing the tab")
}
print("Native host navigation passed")
