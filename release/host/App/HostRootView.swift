import Foundation

#if canImport(UIKit)
import SwiftUI
import UIKit

struct HostRootView: View {
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage("hostGuideCompleted") private var guideCompleted = false
    @AppStorage("hostAppearance") private var appearance = HostAppearance.system.rawValue
    @State private var navigation: HostNavigation
    @ObservedObject private var appLinks: HostAppLinks
    @State private var handledSettingsRequest = 0
    @StateObject private var safari = HostSafariState()
    @StateObject private var model = NativeSettingsModel(store: .appGroup())
    #if IFAKERX_HME_PUBLIC || (DEBUG && IFAKERX_HME_EXPERIMENT)
    @StateObject private var hmeModel = HmeSettingsModel(store: .appGroup())
    #endif
    @State private var showReset = false
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @State private var settingsDestination: HostSettingsDestination? = .siteBehavior
    @State private var settingsColumns = NavigationSplitViewVisibility.all
    /// Opens site behavior on top of the single-column Settings list when Home links to it.
    @State private var showsSiteBehavior = false
    @State private var settingsVisits = 0
    let onAppearanceChange: (String) -> Void

    init(appLinks: HostAppLinks, onAppearanceChange: @escaping (String) -> Void) {
        self.appLinks = appLinks
        self.onAppearanceChange = onAppearanceChange
        _navigation = State(initialValue: HostNavigation(completed: UserDefaults.standard.bool(forKey: "hostGuideCompleted")))
    }

    var body: some View {
        TabView(selection: $navigation.tab) {
            HostHomeView(navigation: $navigation, safari: safari, model: model, openSiteBehavior: openSiteBehavior)
                .overlay(alignment: .bottom) { NativeReloadToast(model: model).padding(16) }
                .tabItem { Label(HostStrings.text("home"), systemImage: "house").accessibilityIdentifier("tab-home") }
                .tag(HostTab.home)
            NavigationStack { NativeExcludedSitesView(model: model) }
                .overlay(alignment: .bottom) { NativeReloadToast(model: model).padding(16) }
                .tabItem { Label(HostStrings.text("excluded-sites"), systemImage: "nosign").accessibilityIdentifier("tab-whitelist") }
                .tag(HostTab.whitelist)
            settings.id(appLinks.settingsRequests)
                .overlay(alignment: .bottom) { NativeReloadToast(model: model).padding(16) }
                .tabItem { Label(HostStrings.text("settings"), systemImage: "gearshape").accessibilityIdentifier("tab-settings") }
                .tag(HostTab.settings)
        }
        .tint(HostTheme.accent)
        .preferredColorScheme(HostAppearance(rawValue: appearance)?.colorScheme)
        .onChange(of: appearance) { value in onAppearanceChange(value) }
        .onChange(of: navigation.completed) { completed in
            if completed { guideCompleted = true }
        }
        .onAppear { safari.refresh(); model.reload() }
        .onReceive(appLinks.$settingsRequests) { request in
            guard request > handledSettingsRequest else { return }
            handledSettingsRequest = request
            settingsDestination = .siteBehavior
            showsSiteBehavior = false
            showReset = false
            safari.showSettingsHelp = false
            navigation.openSettings()
            model.reload()
        }
        .onChange(of: scenePhase) { phase in
            if phase == .active { refreshOnActivation() }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)) { _ in
            refreshOnActivation()
        }
        .fullScreenCover(isPresented: initialGuidePresented) {
            HostGuideView(navigation: $navigation, safari: safari).tint(HostTheme.accent)
        }
        .sheet(isPresented: replayGuidePresented) {
            HostGuideView(navigation: $navigation, safari: safari).tint(HostTheme.accent)
        }
        .sheet(isPresented: rootSettingsHelpPresented) { HostSettingsHelp().tint(HostTheme.accent) }
        .alert(HostStrings.text("reset-title"), isPresented: $showReset) {
            Button(HostStrings.text("cancel"), role: .cancel) {}
            Button(HostStrings.text("reset"), role: .destructive) { resetAppSettings() }
        } message: { Text(HostStrings.text("reset-warning")) }
        #if IFAKERX_HME_PUBLIC || (DEBUG && IFAKERX_HME_EXPERIMENT)
        .modifier(HmeResetFailureAlert(model: hmeModel, retry: { resetAppSettings() }))
        #endif
    }

    private var rootSettingsHelpPresented: Binding<Bool> {
        Binding(get: { navigation.step == nil && safari.showSettingsHelp }, set: { safari.showSettingsHelp = $0 })
    }

    private var initialGuidePresented: Binding<Bool> {
        Binding(get: { !navigation.completed && navigation.step != nil }, set: { presented in
            if !presented { navigation.closeGuide() }
        })
    }

    private var replayGuidePresented: Binding<Bool> {
        Binding(get: { navigation.completed && navigation.step != nil }, set: { presented in
            if !presented { safari.showSettingsHelp = false; navigation.closeGuide() }
        })
    }

    private func refreshOnActivation() {
        #if DEBUG
        // The activation that follows a launch would answer the simulated failure before a test sees it.
        if NativeSettingsModel.failsFirstLoad { return }
        #endif
        safari.refresh()
        model.reload()
    }

    private func resetAppSettings() {
        #if IFAKERX_HME_PUBLIC || (DEBUG && IFAKERX_HME_EXPERIMENT)
        // HME first: the app exclusions stay until HME is off and forgotten.
        Task {
            if await hmeModel.confirmed({ hmeModel.reset() }) { model.reset() }
        }
        #else
        model.reset()
        #endif
    }

    private func openSiteBehavior() {
        settingsDestination = .siteBehavior
        showsSiteBehavior = true
        settingsVisits += 1
        navigation.tab = .settings
    }

    @ViewBuilder private var settings: some View {
        if horizontalSizeClass == .regular {
            NavigationSplitView(columnVisibility: $settingsColumns) {
                List(selection: $settingsDestination) {
                    settingsSections(split: true)
                }
                .listStyle(.sidebar)
                .accessibilityIdentifier("settings-sidebar")
                .navigationTitle(HostStrings.text("settings"))
                .navigationBarTitleDisplayMode(.inline)
                .navigationSplitViewColumnWidth(HostSettingsLayout.sidebarWidth)
            } detail: {
                NavigationStack { settingsDetail }.id(settingsDestination)
            }
            .navigationSplitViewStyle(.balanced)
        } else {
            NavigationStack {
                List {
                    settingsSections(split: false)
                }
                .navigationTitle(HostStrings.text("settings"))
                .navigationBarTitleDisplayMode(.inline)
                .navigationDestination(isPresented: $showsSiteBehavior) { NativeSiteBehaviorsView(model: model) }
            }
            .id(settingsVisits)
        }
    }

    @ViewBuilder private var settingsDetail: some View {
        switch settingsDestination {
            case .siteBehavior:
                NativeSiteBehaviorsView(model: model)
            case .about:
                HostAboutView()
            case nil:
                Text(HostStrings.text("settings")).foregroundStyle(.secondary)
            #if IFAKERX_HME_PUBLIC || (DEBUG && IFAKERX_HME_EXPERIMENT)
            case .hme:
                HmeSettingsView(model: hmeModel)
            #endif
        }
    }

    @ViewBuilder private func settingsSections(split: Bool) -> some View {
        #if IFAKERX_HME_PUBLIC || (DEBUG && IFAKERX_HME_EXPERIMENT)
        Section { HmeSettingsLink(model: hmeModel, split: split) }
        #endif
        NativePolicyNotice(model: model)
        Section {
            if split {
                HostRowLabel(title: HostStrings.text("site-behavior"), symbol: "slider.horizontal.3", selected: settingsDestination == .siteBehavior)
                    .tag(HostSettingsDestination.siteBehavior)
                    .accessibilityIdentifier("site-behavior-link")
            } else {
                NavigationLink { NativeSiteBehaviorsView(model: model) } label: {
                    HostRowLabel(title: HostStrings.text("site-behavior"), symbol: "slider.horizontal.3")
                }.accessibilityIdentifier("site-behavior-link")
            }
        } header: {
            Text(HostStrings.text("autofill"))
        } footer: {
            Text(HostStrings.text("site-defaults")).foregroundStyle(HostTheme.supportingText)
        }
        Section("Safari") {
            Button { safari.openSettings() } label: { HostRowLabel(title: HostStrings.text("extension"), symbol: "gearshape") }
        }
        Section(HostStrings.text("display")) {
            if split { appearancePicker.pickerStyle(.menu) }
            else { appearancePicker }
        }
        Section(HostStrings.text("support")) {
            Button { safari.showSettingsHelp = false; navigation.showGuide() } label: { HostRowLabel(title: HostStrings.text("how-to"), symbol: "questionmark.circle") }
                .accessibilityIdentifier("show-guide")
            if split {
                HostRowLabel(title: HostStrings.text("about"), symbol: "info.circle", selected: settingsDestination == .about)
                    .tag(HostSettingsDestination.about)
                    .accessibilityIdentifier("about-link")
            } else {
                NavigationLink { HostAboutView() } label: { HostRowLabel(title: HostStrings.text("about"), symbol: "info.circle") }
                    .accessibilityIdentifier("about-link")
            }
        }
        Section {
            Button(HostStrings.text("reset-settings"), role: .destructive) { showReset = true }.accessibilityIdentifier("native-reset")
        }
    }

    private var appearancePicker: some View {
        Picker(selection: $appearance) {
            ForEach(HostAppearance.allCases, id: \.rawValue) { item in Text(item.title).tag(item.rawValue) }
        } label: {
            HostRowLabel(title: HostStrings.text("appearance"), symbol: "circle.lefthalf.filled")
        }.accessibilityIdentifier("appearance-picker")
    }
}

/// The dashboard: what Safari and the app settings report, and the current filling setup.
struct HostHomeView: View {
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Binding var navigation: HostNavigation
    @ObservedObject var safari: HostSafariState
    @ObservedObject var model: NativeSettingsModel
    let openSiteBehavior: () -> Void
    @State private var showsDefaults = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    statusCard.padding(.vertical, 8)
                }
                NativePolicyNotice(model: model, showReloadButton: false)
                overview
            }
            .listStyle(.insetGrouped)
            .accessibilityIdentifier("home-list")
            .navigationTitle("iFakerX")
            .navigationBarTitleDisplayMode(.large)
            .navigationDestination(isPresented: $showsDefaults) { NativeDefaultsEditor(model: model) }
        }
    }

    private var homeState: HostHomeState {
        HostHomeState(extensionStatus: safari.status, settingsState: model.settingsState)
    }

    private var statusTint: Color {
        if homeState.isEnabled { return .green }
        return homeState.isWarning ? .orange : .secondary
    }

    @ViewBuilder private var statusCard: some View {
        if horizontalSizeClass == .regular {
            HStack(spacing: 24) {
                statusRow
                statusAction.frame(width: 280)
            }
        } else {
            VStack(spacing: 16) {
                statusRow
                statusAction
            }
        }
    }

    private var statusRow: some View {
        HStack(spacing: 14) {
            HostAppIcon(size: 48)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Image(systemName: homeState.symbol).foregroundStyle(statusTint).accessibilityHidden(true)
                    Text(homeState.title).accessibilityIdentifier("extension-status")
                }
                .font(.headline)
                Text(homeState.subtitle)
                    .font(.subheadline)
                    .foregroundStyle(HostTheme.supportingText)
                    .accessibilityIdentifier("home-status-detail")
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if HostSafariState.canCheckState && !homeState.isChecking && !homeState.needsReload {
                Button { safari.refresh(); model.reload() } label: {
                    Image(systemName: "arrow.clockwise")
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.borderless)
                .accessibilityLabel(HostStrings.text("check-again"))
                .accessibilityIdentifier("home-check-again")
            }
        }
    }

    /// Opening Safari is only the main action while something there needs attention.
    @ViewBuilder private var statusAction: some View {
        if homeState.needsReload {
            Button(HostStrings.text("reload-settings")) { model.reload() }
                .buttonStyle(HostPrimaryButton())
                .accessibilityIdentifier("home-reload-settings")
        } else if homeState.isWarning {
            Button(HostSettingsHelp.buttonTitle) { safari.openSettings() }
                .buttonStyle(HostPrimaryButton())
                .accessibilityIdentifier("home-safari-settings")
        } else {
            Button(homeState == .safari(.unknown) ? HostSettingsHelp.buttonTitle : HostStrings.text("check-safari-settings")) { safari.openSettings() }
                .buttonStyle(HostSecondaryButton())
                .accessibilityIdentifier("home-safari-settings")
        }
    }

    private var overview: some View {
        // After a refused save the loaded copy may be outdated, so no value is shown until a reload succeeds.
        let policy = model.settingsState == .ready ? model.snapshot?.policy : nil
        return Section(HostStrings.text("overview")) {
            overviewRow("overview-default", symbol: "slider.horizontal.3", action: openDefaults,
                        value: policy.map { HostStrings.text("mode-" + $0.effectiveDefaultBehavior.mode) } ?? "—")
            overviewRow("excluded-sites", symbol: "nosign", action: { navigation.tab = .whitelist },
                        value: siteCount(policy?.excludedOrigins.count))
            overviewRow("site-overrides", symbol: "globe", action: openSiteBehavior,
                        value: siteCount(policy?.siteOverrides.count))
            if !statusCardShowsSetupSteps {
                overviewRow("setup-guide", symbol: "questionmark.circle", action: { navigation.showGuide() })
            }
        }
    }

    /// Where Safari cannot report its state, the status card already offers the setup steps.
    private var statusCardShowsSetupSteps: Bool {
        !HostSafariState.canCheckState && homeState == .safari(.unknown)
    }

    /// Without readable settings there are no defaults to edit; site behavior shows what went wrong.
    private func openDefaults() {
        if model.canEdit { showsDefaults = true }
        else { openSiteBehavior() }
    }

    private func siteCount(_ count: Int?) -> String {
        count.map { String(format: HostStrings.text("site-count"), $0) } ?? "—"
    }

    private func overviewRow(_ key: String, symbol: String, action: @escaping () -> Void, value: String? = nil) -> some View {
        Button(action: action) {
            LabeledContent {
                HStack(spacing: 8) {
                    if let value { Text(value).monospacedDigit().foregroundStyle(Color.secondary) }
                    Image(systemName: "chevron.forward")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(.tertiary)
                        .accessibilityHidden(true)
                }
            } label: {
                HostRowLabel(title: HostStrings.text(key), symbol: symbol)
            }
        }
        .accessibilityIdentifier("home-" + key)
    }
}
#endif
