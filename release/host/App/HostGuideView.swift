import Foundation

#if canImport(UIKit)
import SwiftUI
import UIKit

struct HostGuideView: View {
    @AppStorage("hostAppearance") private var appearance = HostAppearance.system.rawValue
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Binding var navigation: HostNavigation
    @ObservedObject var safari: HostSafariState
    /// The visible page. It outlives `navigation.step`, so the carousel stays still while the guide is dismissed.
    @State private var page: HostGuideStep
    @State private var isReplay: Bool

    init(navigation: Binding<HostNavigation>, safari: HostSafariState) {
        _navigation = navigation
        self.safari = safari
        _page = State(initialValue: navigation.wrappedValue.step ?? .welcome)
        _isReplay = State(initialValue: navigation.wrappedValue.completed)
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                TabView(selection: $page) {
                    ForEach(HostGuideStep.allCases, id: \.self) { step in
                        guidePage(step).tag(step)
                    }
                }
                .tabViewStyle(.page(indexDisplayMode: .never))
                footer
            }
            .background(HostTheme.canvas.ignoresSafeArea())
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .navigationBarTrailing) { dismissButton } }
        }
        .interactiveDismissDisabled(!navigation.completed)
        .tint(HostTheme.accent)
        .preferredColorScheme(HostAppearance(rawValue: appearance)?.colorScheme)
        .sheet(isPresented: $safari.showSettingsHelp) { HostSettingsHelp() }
        .onAppear { safari.showSettingsHelp = false; safari.refresh() }
        .onChange(of: page) { navigation.selectStep($0) }
        .onChange(of: navigation.step) { step in
            guard let step, step != page else { return }
            withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.3)) { page = step }
        }
    }

    @ViewBuilder private var dismissButton: some View {
        if !isReplay {
            Button(HostStrings.text("guide-later")) { safari.showSettingsHelp = false; navigation.deferSetup() }
                .accessibilityIdentifier("guide-later")
        } else if #available(iOS 26.0, *) {
            Button(role: .close) { safari.showSettingsHelp = false; navigation.closeGuide() }
                .accessibilityLabel(HostStrings.text("close-guide"))
                .accessibilityIdentifier("guide-close")
        } else {
            Button(HostStrings.text("close")) { safari.showSettingsHelp = false; navigation.closeGuide() }
                .accessibilityLabel(HostStrings.text("close-guide"))
                .accessibilityIdentifier("guide-close")
        }
    }

    // MARK: Pages

    private func guidePage(_ step: HostGuideStep) -> some View {
        GeometryReader { geometry in
            let wide = geometry.size.width >= 760 && geometry.size.width > geometry.size.height
            ScrollView {
                Group {
                    if wide {
                        HStack(spacing: 56) {
                            illustration(step).frame(maxWidth: 420)
                            copy(step, alignment: .leading)
                        }
                        .frame(maxWidth: 920)
                    } else {
                        VStack(spacing: 32) {
                            illustration(step)
                            copy(step, alignment: .center)
                        }
                        .frame(maxWidth: 520)
                    }
                }
                .padding(.horizontal, 24)
                .padding(.vertical, 16)
                .frame(maxWidth: .infinity, minHeight: geometry.size.height)
            }
            .scrollBounceBehavior(.basedOnSize)
        }
    }

    @ViewBuilder private func illustration(_ step: HostGuideStep) -> some View {
        switch step {
            case .welcome: GuideAutofillIllustration()
            case .setup: GuideSafariSetupIllustration(status: safari.status) { safari.refresh() }
        }
    }

    private func copy(_ step: HostGuideStep, alignment: HorizontalAlignment) -> some View {
        VStack(alignment: alignment, spacing: 10) {
            Text(HostStrings.text(step == .welcome ? "intro-title" : "guide-setup-title"))
                .font(.title.bold())
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("guide-title")
            Text(HostStrings.text(step == .welcome ? "intro-subtitle" : "guide-setup-subtitle"))
                .foregroundStyle(HostTheme.supportingText)
                .accessibilityIdentifier("guide-last-text")
        }
        .multilineTextAlignment(alignment == .center ? .center : .leading)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: Alignment(horizontal: alignment, vertical: .center))
    }

    // MARK: Footer

    private var footer: some View {
        VStack(spacing: 4) {
            HStack(spacing: 0) {
                ForEach(HostGuideStep.allCases, id: \.self) { pageDot($0) }
            }
            Button(primaryAction.title) { perform(primaryAction) }
                .buttonStyle(HostPrimaryButton())
                .frame(maxWidth: 480)
                .accessibilityIdentifier("guide-next")
            if !HostSafariState.canCheckState { manualConfirmation }
        }
        .padding(.horizontal, 24)
        .padding(.bottom, 16)
    }

    /// Keeps its space on every page, so the primary button does not move during a swipe.
    private var manualConfirmation: some View {
        let offered = page.offersManualConfirmation(canCheckState: HostSafariState.canCheckState)
        return Button { navigation.finish() } label: {
            Text(HostStrings.text("guide-done"))
                .font(.subheadline.weight(.semibold))
                .multilineTextAlignment(.center)
                .padding(.horizontal, 16)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .opacity(offered ? 1 : 0)
        .allowsHitTesting(offered)
        .accessibilityHidden(!offered)
        .accessibilityIdentifier("guide-confirm-manually")
    }

    private func pageDot(_ step: HostGuideStep) -> some View {
        Button { navigation.selectStep(step) } label: {
            Capsule()
                .fill(step == page ? AnyShapeStyle(HostTheme.accent) : AnyShapeStyle(.tertiary))
                .frame(width: step == page ? 24 : 8, height: 8)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.2), value: page)
        .accessibilityLabel("\(step.rawValue + 1) / \(HostGuideStep.allCases.count)")
        .accessibilityAddTraits(step == page ? .isSelected : [])
        .accessibilityIdentifier("guide-page-\(step.rawValue + 1)")
    }

    private var primaryAction: HostGuideAction {
        page.action(extensionStatus: safari.status, canCheckState: HostSafariState.canCheckState)
    }

    private func perform(_ action: HostGuideAction) {
        switch action {
            case .openSettings, .viewSteps: safari.openSettings()
            case .next, .finish, .confirmManually: navigation.advance()
        }
    }
}
#endif
