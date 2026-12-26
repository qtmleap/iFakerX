import Foundation

func require(_ condition: @autoclosure () -> Bool, _ message: String) {
    if !condition() {
        FileHandle.standardError.write(Data((message + "\n").utf8))
        exit(1)
    }
}

let statuses: [HostExtensionStatus] = [.checking, .enabled, .disabled, .unknown, .failed]
require(HostGuideStep.allCases == [.welcome, .setup], "The guide has exactly two pages")

var navigation = HostNavigation(completed: false)
require(navigation.step == .welcome && !navigation.completed && navigation.tab == .home, "First launch must start at the welcome page")
navigation.closeGuide()
navigation.showGuide()
require(navigation.step == .welcome && !navigation.completed, "First launch is neither closable nor replayable")
navigation.selectStep(.setup)
require(navigation.step == .setup && !navigation.completed, "A swipe forward must not complete the guide")
navigation.showGuide()
navigation.closeGuide()
require(navigation.step == .setup && !navigation.completed, "An unfinished guide must not reset or close")
navigation.selectStep(.welcome)
require(navigation.step == .welcome && !navigation.completed, "A swipe back returns to the welcome page")
navigation.advance()
require(navigation.step == .setup && !navigation.completed, "Continue moves to setup")
navigation.advance()
require(navigation.step == nil && navigation.completed && navigation.tab == .home, "Finishing returns Home")
navigation.selectStep(.setup)
navigation.advance()
navigation.tab = .settings
navigation.deferSetup()
require(navigation.step == nil && navigation.completed && navigation.tab == .settings, "A closed guide ignores page changes and deferral")

// Setting up later is reachable from every page, whatever Safari reports.
for page in HostGuideStep.allCases {
    var deferred = HostNavigation(completed: false)
    deferred.selectStep(page)
    deferred.deferSetup()
    require(deferred.step == nil && deferred.completed && deferred.tab == .home, "Later must leave the first run from \(page)")
    require(HostNavigation(completed: deferred.completed).step == nil, "A deferred guide must not return on relaunch")

    var linked = HostNavigation(completed: false)
    linked.openSettings()
    require(linked.step == .welcome && !linked.completed && linked.tab == .home, "A link must not skip the guide")
    linked.selectStep(page)
    linked.deferSetup()
    require(linked.step == nil && linked.completed && linked.tab == .settings, "Later must honor a pending Settings link")
}
var finished = HostNavigation(completed: false)
finished.openSettings()
finished.advance()
finished.advance()
require(finished.completed && finished.tab == .settings, "Finishing must honor a pending Settings link")
finished.tab = .home
finished.showGuide()
finished.deferSetup()
require(finished.tab == .home, "A consumed Settings link must not apply again")

for tab in [HostTab.home, .whitelist, .settings] {
    var replay = HostNavigation(completed: true)
    require(replay.step == nil, "Completed launch must show the app")
    replay.tab = tab
    replay.showGuide()
    require(replay.step == .welcome && replay.completed, "A replay starts at the welcome page")
    replay.selectStep(.setup)
    replay.closeGuide()
    require(replay.step == nil && replay.completed && replay.tab == tab, "Closing a replay keeps the tab")
    replay.showGuide()
    require(replay.step == .welcome, "A reopened replay starts again")
    replay.deferSetup()
    require(replay.step == nil && replay.completed && replay.tab == tab, "Deferring a replay only closes it")
}
var warm = HostNavigation(completed: true)
warm.showGuide()
warm.openSettings()
require(warm.step == nil && warm.tab == .settings, "A Settings link closes a replay")

for status in statuses {
    for canCheckState in [true, false] {
        require(HostGuideStep.welcome.action(extensionStatus: status, canCheckState: canCheckState) == .next, "Welcome always continues")
        let expected: HostGuideAction = status == .enabled ? .finish : canCheckState ? .openSettings : .confirmManually
        require(HostGuideStep.setup.action(extensionStatus: status, canCheckState: canCheckState) == expected,
            "Setup may only claim completion for an observed enabled extension or an explicit manual confirmation")
    }
}
require(HostGuideAction.openSettings.title == "open-safari-settings" && HostGuideAction.confirmManually.title == "guide-done", "Each action is labeled")

require(HostExtensionStatus.enabled.title == "extension-enabled", "Enabled must not claim site permission")
require(HostExtensionStatus.disabled.title == "extension-disabled", "Disabled state must remain explicit")
require(HostExtensionStatus.unknown.title == "extension-unknown", "Old OS or unknown state must not claim enabled")
require(HostExtensionStatus.failed.title == "extension-failed", "Error must not appear enabled")
let homeStates: [(HostExtensionStatus, String, String)] = [
    (.checking, "extension-checking", "ellipsis.circle"),
    (.enabled, "home-on", "checkmark.circle.fill"),
    (.disabled, "extension-disabled", "power.circle"),
    (.unknown, "home-check-settings", "questionmark.circle"),
    (.failed, "home-check-settings", "questionmark.circle")
]
for (status, title, symbol) in homeStates {
    require(status.homeTitle == title, "Home must show the observed Safari state")
    require(status.homeSymbol == symbol, "Only observed enabled Safari may show a success mark")
    require(status.isEnabled == (symbol == "checkmark.circle.fill"), "Unknown, failed and checking must not appear enabled")
}
for status in statuses {
    let ready = HostHomeState(extensionStatus: status, settingsReady: true)
    require(ready.title == status.homeTitle && ready.symbol == status.homeSymbol && ready.subtitle == status.homeSubtitle
        && ready.isEnabled == status.isEnabled, "Readable settings must show the observed Safari state")
    let unready = HostHomeState(extensionStatus: status, settingsReady: false)
    require(!unready.isEnabled && unready.symbol != "checkmark.circle.fill", "Unreadable settings must never appear active")
    require((unready == .settingsAttention) == (status != .checking), "Unreadable settings need attention once Safari was checked")
}
require(HostHomeState.settingsAttention.title == "home-settings-attention" && HostHomeState.settingsAttention.symbol == "exclamationmark.triangle.fill"
    && HostHomeState.settingsAttention.subtitle == "home-subtitle-attention", "The attention state must be distinct")
require(HostAppearance(rawValue: "bad") == nil, "Invalid appearance must not become a valid setting")
require(HostAppearance.allCases.count == 3, "System, light and dark must be selectable")
require(HostSettingsDestination.allCases == [.siteBehavior, .about], "Settings sidebar must expose only behavior and about destinations")
require(HostSettingsDestination(rawValue: "siteBehavior") == .siteBehavior && HostSettingsDestination(rawValue: "bad") == nil, "Settings destination identifiers must be stable")
print("Native host navigation passed")
