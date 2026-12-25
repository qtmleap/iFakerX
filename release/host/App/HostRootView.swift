import Foundation

#if canImport(UIKit)
import SwiftUI

struct HostRootView: View {
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage("hostGuideCompleted") private var guideCompleted = false
    @AppStorage("hostAppearance") private var appearance = HostAppearance.system.rawValue
    @State private var navigation: HostNavigation
    @ObservedObject private var appLinks: HostAppLinks
    @State private var handledSettingsRequest = 0
    @StateObject private var safari = HostSafariState()
    @StateObject private var model = NativeSettingsModel(store: .appGroup())
    @State private var showReset = false
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.verticalSizeClass) private var verticalSizeClass
    @State private var settingsDestination: HostSettingsDestination? = .siteBehavior
    let onAppearanceChange: (String) -> Void

    init(appLinks: HostAppLinks, onAppearanceChange: @escaping (String) -> Void) {
        self.appLinks = appLinks
        self.onAppearanceChange = onAppearanceChange
        _navigation = State(initialValue: HostNavigation(completed: UserDefaults.standard.bool(forKey: "hostGuideCompleted")))
    }

    var body: some View {
        TabView(selection: $navigation.tab) {
            home
                .tabItem { Label(HostStrings.text("home"), systemImage: "house").accessibilityIdentifier("tab-home") }
                .tag(HostTab.home)
            NavigationStack { NativeExcludedSitesView(model: model) }
                .overlay(alignment: .bottom) { NativeReloadToast(model: model).padding(16) }
                .tabItem { Label(HostStrings.text("excluded-sites"), systemImage: "globe").accessibilityIdentifier("tab-whitelist") }
                .tag(HostTab.whitelist)
            settings.id(appLinks.settingsRequests)
                .overlay(alignment: .bottom) { NativeReloadToast(model: model).padding(16) }
                .tabItem { Label(HostStrings.text("settings"), systemImage: "gearshape").accessibilityIdentifier("tab-settings") }
                .tag(HostTab.settings)
        }
        .tint(Color(red: 0.40, green: 0.40, blue: 0.90))
        .accentColor(Color(red: 0.40, green: 0.40, blue: 0.90))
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
            showReset = false
            safari.showSettingsHelp = false
            navigation.openSettings()
            model.reload()
        }
        .onChange(of: scenePhase) { phase in
            if phase == .active { safari.refresh(); model.reload() }
        }
        .fullScreenCover(isPresented: initialGuidePresented) {
            HostGuideView(navigation: $navigation, usesCenteredLayout: usesRegularLayout, safari: safari)
        }
        .sheet(isPresented: replayGuidePresented) {
            HostGuideView(navigation: $navigation, usesCenteredLayout: usesRegularLayout, safari: safari)
        }
        .sheet(isPresented: rootSettingsHelpPresented) { HostSettingsHelp() }
        .alert(HostStrings.text("reset-title"), isPresented: $showReset) {
            Button(HostStrings.text("cancel"), role: .cancel) {}
            Button(HostStrings.text("reset"), role: .destructive) { model.reset() }
        } message: { Text(HostStrings.text("reset-warning")) }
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

    private var home: some View {
        NavigationStack {
            Group {
                if usesRegularLayout { padHome }
                else { phoneHome }
            }
            .navigationTitle("iFakerX")
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    private var phoneHome: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(spacing: 28) {
                    Image("LargeIcon").resizable().scaledToFit().frame(width: 88, height: 88).clipShape(RoundedRectangle(cornerRadius: 20))
                    Text(HostStrings.text("home-autofill")).font(.title.bold())
                        .accessibilityIdentifier("home-title")
                    VStack(spacing: 12) {
                        Image(systemName: homeState.symbol)
                            .font(.system(size: 88, weight: .light))
                            .foregroundStyle(homeTint)
                            .accessibilityHidden(true)
                        Text(homeState.title).font(.largeTitle.bold())
                            .multilineTextAlignment(.center)
                            .accessibilityIdentifier("extension-status")
                        if homeState.isEnabled {
                            Text(HostStrings.text("home-extension-enabled"))
                                .font(.subheadline).foregroundStyle(.secondary)
                                .multilineTextAlignment(.center)
                                .accessibilityIdentifier("home-access-status")
                        }
                    }
                    NativePolicyNotice(model: model)
                }
                .frame(maxWidth: 480)
                .frame(maxWidth: .infinity)
                .padding(24)
            }
            .accessibilityIdentifier("home-phone-scroll")
            .overlay(alignment: .bottom) { NativeReloadToast(model: model).padding(16) }
            Button(HostSettingsHelp.buttonTitle) { safari.openSettings() }
                .buttonStyle(HostPrimaryButton())
                .accessibilityIdentifier("home-safari-settings")
                .frame(maxWidth: 480)
                .frame(maxWidth: .infinity)
                .padding(.horizontal, 24)
                .padding(.top, 12)
                .padding(.bottom, 24)
        }
    }

    private var padHome: some View {
        GeometryReader { safeGeometry in
            GeometryReader { geometry in
                let safeFrame = safeGeometry.frame(in: .global)
                let fullFrame = geometry.frame(in: .global)
                let topInset = max(0, max(safeGeometry.safeAreaInsets.top, safeFrame.minY - fullFrame.minY))
                let bottomInset = max(0, max(safeGeometry.safeAreaInsets.bottom, fullFrame.maxY - safeFrame.maxY))
                padHomeLayout(size: geometry.size, topInset: topInset, bottomInset: bottomInset)
            }
            .ignoresSafeArea(.container)
        }
    }

    private func padHomeLayout(size: CGSize, topInset: CGFloat, bottomInset: CGFloat) -> some View {
        ViewThatFits(in: .vertical) {
            VStack(spacing: 0) {
                padHomeHeader
                    .padding(.top, topInset)
                    .padding(.bottom, 24)
                    .frame(minHeight: max(0, size.height / 2 - 66))
                    .fixedSize(horizontal: false, vertical: true)
                padHomeIndicator
                Spacer(minLength: 32)
                VStack(spacing: 12) {
                    NativePolicyNotice(model: model)
                    padHomeActions
                }
                .frame(maxWidth: 320)
                .fixedSize(horizontal: false, vertical: true)
                .overlay(alignment: .top) { padHomeToast }
                .padding(.bottom, max(56, bottomInset + 22))
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .padding(.horizontal, 48)
            VStack(spacing: 16) {
                ScrollView {
                    VStack(spacing: 28) {
                        padHomeHeader
                        padHomeIndicator
                        NativePolicyNotice(model: model)
                    }
                    .frame(maxWidth: 560)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 24)
                }
                .scrollBounceBehavior(.basedOnSize)
                .accessibilityIdentifier("home-ipad-scroll")
                padHomeActions
                    .frame(maxWidth: 320)
                    .fixedSize(horizontal: false, vertical: true)
                    .overlay(alignment: .top) { padHomeToast }
                    .padding(.bottom, max(24, bottomInset + 12))
            }
            .padding(.top, topInset)
            .padding(.horizontal, 24)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("home-ipad-layout")
    }

    private var padHomeHeader: some View {
        VStack(spacing: 24) {
            Image("LargeIcon").resizable().scaledToFit()
                .frame(width: 160, height: 160)
                .clipShape(RoundedRectangle(cornerRadius: 36))
            Text(HostStrings.text("home-autofill")).font(.largeTitle.bold())
                .multilineTextAlignment(.center)
                .frame(maxWidth: 560)
                .accessibilityIdentifier("home-title")
        }
        .frame(maxWidth: 560)
        .fixedSize(horizontal: false, vertical: true)
    }

    private var padHomeIndicator: some View {
        VStack(spacing: 18) {
            Image(systemName: homeState.symbol).resizable().scaledToFit()
                .frame(width: 132, height: 132)
                .foregroundStyle(homeTint)
                .accessibilityHidden(true)
            Text(homeState.title).font(.largeTitle.bold())
                .multilineTextAlignment(.center)
                .accessibilityIdentifier("extension-status")
            if homeState.isEnabled {
                Text(HostStrings.text("home-extension-enabled"))
                    .font(.body).foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .accessibilityIdentifier("home-access-status")
            }
        }
        .frame(maxWidth: 560)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("home-status-indicator")
    }

    private var padHomeActions: some View {
        VStack(spacing: 8) {
            Button(HostSettingsHelp.buttonTitle) { safari.openSettings() }
                .buttonStyle(HostPrimaryButton()).accessibilityIdentifier("home-safari-settings")
        }
    }

    /// Floats just above the bottom actions, so they stay reachable.
    private var padHomeToast: some View {
        NativeReloadToast(model: model).alignmentGuide(.top) { $0[.bottom] + 12 }
    }

    private var homeState: HostHomeState {
        HostHomeState(extensionStatus: safari.status, settingsReady: model.canEdit)
    }

    private var homeTint: Color {
        if homeState == .settingsAttention { return .orange }
        return homeState.isEnabled ? .accentColor : .secondary
    }

    private var usesRegularLayout: Bool {
        horizontalSizeClass == .regular && verticalSizeClass == .regular
    }

    @ViewBuilder private var settings: some View {
        GeometryReader { geometry in
            if HostSettingsLayout.usesColumns(availableWidth: Double(geometry.size.width), regular: usesRegularLayout) {
                HStack(spacing: 0) {
                    NavigationStack {
                        List(selection: $settingsDestination) {
                            settingsSections(split: true)
                        }
                        .listStyle(.sidebar)
                        .accessibilityIdentifier("settings-sidebar")
                        .navigationTitle(HostStrings.text("settings"))
                        .navigationBarTitleDisplayMode(.inline)
                    }
                    .frame(width: HostSettingsLayout.sidebarWidth)
                    Divider()
                    NavigationStack { settingsDetail }.id(settingsDestination)
                }
            } else {
                NavigationStack {
                    List {
                        settingsSections(split: false)
                    }
                    .navigationTitle(HostStrings.text("settings"))
                    .navigationBarTitleDisplayMode(.inline)
                }
            }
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
        }
    }

    @ViewBuilder private func settingsSections(split: Bool) -> some View {
        NativePolicyNotice(model: model)
        Section {
            if split {
                Label(HostStrings.text("site-behavior"), systemImage: "slider.horizontal.3")
                    .tag(HostSettingsDestination.siteBehavior)
                    .accessibilityIdentifier("site-behavior-link")
            } else {
                NavigationLink { NativeSiteBehaviorsView(model: model) } label: {
                    Label(HostStrings.text("site-behavior"), systemImage: "slider.horizontal.3")
                }.accessibilityIdentifier("site-behavior-link")
            }
        } header: {
            Text(HostStrings.text("behavior"))
        } footer: {
            Text(HostStrings.text("site-defaults"))
        }
        Section("Safari") {
            Button { safari.openSettings() } label: { Label(HostStrings.text("extension"), systemImage: "gearshape") }
        }
        Section(HostStrings.text("display")) {
            if split { appearancePicker.pickerStyle(.menu) }
            else { appearancePicker }
        }
        Section {
            Button { safari.showSettingsHelp = false; navigation.showGuide() } label: { Label(HostStrings.text("how-to"), systemImage: "questionmark.circle") }
                .accessibilityIdentifier("show-guide")
            if split {
                Label(HostStrings.text("about"), systemImage: "info.circle")
                    .tag(HostSettingsDestination.about)
                    .accessibilityIdentifier("about-link")
            } else {
                NavigationLink { HostAboutView() } label: { Label(HostStrings.text("about"), systemImage: "info.circle") }
                    .accessibilityIdentifier("about-link")
            }
        }
        Section {
            Button(HostStrings.text("reset-settings"), role: .destructive) { showReset = true }.accessibilityIdentifier("native-reset")
        }
    }

    private var appearancePicker: some View {
        Picker(HostStrings.text("appearance"), selection: $appearance) {
            ForEach(HostAppearance.allCases, id: \.rawValue) { item in Text(item.title).tag(item.rawValue) }
        }.accessibilityIdentifier("appearance-picker")
    }
}
#endif
