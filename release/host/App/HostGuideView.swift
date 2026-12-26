import Foundation

#if canImport(UIKit)
import SwiftUI
import UIKit

struct HostGuideView: View {
    @AppStorage("hostAppearance") private var appearance = HostAppearance.system.rawValue
    @Binding var navigation: HostNavigation
    let usesCenteredLayout: Bool
    @ObservedObject var safari: HostSafariState
    @State private var manualConfirmed = false

    var body: some View {
        NavigationStack(path: guidePath) {
            introduction(.intro)
                .navigationDestination(for: HostGuideStep.self) { step in introduction(step) }
        }
        .interactiveDismissDisabled(!navigation.completed)
        .preferredColorScheme(HostAppearance(rawValue: appearance)?.colorScheme)
        .sheet(isPresented: $safari.showSettingsHelp) { HostSettingsHelp() }
        .onAppear { manualConfirmed = false; safari.showSettingsHelp = false; safari.refresh() }
    }

    private var guidePath: Binding<[HostGuideStep]> {
        Binding(get: { navigation.guidePath }, set: { navigation.setGuidePath($0) })
    }

    @ViewBuilder private var closeButton: some View {
        if #available(iOS 26.0, *) {
            Button(role: .close) { safari.showSettingsHelp = false; navigation.closeGuide() }
                .accessibilityLabel(HostStrings.text("close-guide"))
                .accessibilityIdentifier("guide-close")
        } else {
            Button(HostStrings.text("close-guide")) { safari.showSettingsHelp = false; navigation.closeGuide() }
                .accessibilityIdentifier("guide-close")
        }
    }

    private func introduction(_ step: HostGuideStep) -> some View {
        GeometryReader { geometry in
            let compact = geometry.size.height < 620
            ViewThatFits(in: .vertical) {
                guideContent(step, compact: compact)
                ScrollView {
                    guideContent(step, compact: compact)
                }
                .scrollBounceBehavior(.basedOnSize)
            }
            .frame(maxWidth: 480)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .padding(.horizontal, 24)
            .padding(.top, usesCenteredLayout ? 16 : 0)
        }
        .safeAreaInset(edge: .bottom) {
            guideButton(step)
                .frame(maxWidth: .infinity)
                .padding(24)
                .background(Color(uiColor: .systemBackground))
        }
        .background(Color(uiColor: .systemBackground))
        .navigationTitle(HostStrings.text("how-to"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if navigation.completed {
                ToolbarItem(placement: .navigationBarTrailing) { closeButton }
            }
        }
    }

    private func canAdvance(_ step: HostGuideStep) -> Bool {
        step.canAdvance(extensionStatus: safari.status, canCheckState: HostSafariState.canCheckState, manualConfirmed: manualConfirmed)
    }

    private func guideButton(_ step: HostGuideStep) -> some View {
        Button { navigation.advance(allowed: canAdvance(step)) } label: {
            Text(step == .intro ? HostStrings.text("get-started") : step == .sitePermission ? HostStrings.text("go-home") : HostStrings.text("next"))
        }
        .buttonStyle(HostPrimaryButton())
        .disabled(!canAdvance(step))
        .accessibilityIdentifier("guide-next")
        .frame(maxWidth: usesCenteredLayout ? 320 : 480)
    }

    private func guideContent(_ step: HostGuideStep, compact: Bool) -> some View {
        VStack(alignment: .leading, spacing: compact ? 12 : 28) {
            Group {
                if step == .intro { Image("LargeIcon").resizable().scaledToFit().clipShape(RoundedRectangle(cornerRadius: 28)) }
                else { Image(systemName: step == .extensionSettings ? "gearshape" : "globe").resizable().scaledToFit().padding(compact ? 12 : 24).foregroundStyle(Color.accentColor) }
            }
            .frame(width: compact ? 72 : 132, height: compact ? 72 : 132)
            .frame(maxWidth: .infinity)
            .padding(.top, compact ? 8 : 32)
            .accessibilityHidden(true)
            HStack(spacing: 10) {
                ForEach(HostGuideStep.allCases, id: \.rawValue) { item in
                    Capsule().fill(item == step ? Color.accentColor : Color.secondary.opacity(0.3))
                        .frame(width: item == step ? 24 : 8, height: 8)
                }
            }
            .frame(maxWidth: .infinity)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(step.rawValue + 1) / 3")
            ZStack(alignment: .topLeading) {
                ForEach(HostGuideStep.allCases, id: \.rawValue) { candidate in
                    Text(HostStrings.text(candidate == .intro ? "intro-title" : candidate == .extensionSettings ? "enable-extension" : "all-sites-title"))
                        .font(compact ? .title.bold() : .largeTitle.bold())
                        .opacity(candidate == step ? 1 : 0)
                        .accessibilityHidden(candidate != step)
                        .accessibilityIdentifier(candidate == step ? "guide-title" : "")
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, 8)
            guideCopy(step, compact: compact)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("guide-body-start")
        }
        .padding(.top, compact ? 8 : 0)
        .padding(.bottom, compact ? 12 : 24)
        .fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder private func guideCopy(_ step: HostGuideStep, compact: Bool) -> some View {
        switch step {
        case .intro:
            VStack(alignment: .leading, spacing: 14) {
                Text(HostStrings.text("intro-subtitle")).foregroundStyle(.secondary).accessibilityIdentifier("guide-last-text")
            }.multilineTextAlignment(.leading)
        case .extensionSettings:
            VStack(alignment: .leading, spacing: compact ? 12 : 18) {
                HostStepRow(number: 1, text: HostStrings.text("open-settings"))
                HostStepRow(number: 2, text: HostSettingsHelp.settingsPath)
                HostStepRow(number: 3, text: HostStrings.text("turn-on-ifakerx"))
                Button { safari.openSettings() } label: { Label(HostSettingsHelp.buttonTitle, systemImage: "gearshape") }
                    .buttonStyle(.bordered)
                    .controlSize(.large)
                    .accessibilityIdentifier("open-safari-settings")
                if HostSafariState.canCheckState {
                    HStack {
                        Text(safari.status.title).foregroundStyle(.secondary)
                            .accessibilityIdentifier("guide-extension-status")
                        Spacer()
                        if !safari.status.isEnabled && safari.status != .checking {
                            Button(HostStrings.text("check-again")) { safari.refresh() }
                                .accessibilityIdentifier("guide-check-again")
                        }
                    }
                    .font(.footnote)
                    if step.canSkipFallback(extensionStatus: safari.status, canCheckState: HostSafariState.canCheckState) {
                        Button(HostStrings.text("guide-skip-fallback")) {
                            safari.showSettingsHelp = false
                            navigation.skipGuideFallback(allowed: true)
                        }
                        .buttonStyle(.borderless)
                        .font(.footnote)
                        .accessibilityIdentifier("guide-skip-fallback")
                    }
                } else {
                    Toggle(HostStrings.text("manually-enabled"), isOn: $manualConfirmed)
                        .accessibilityIdentifier("guide-manual-enabled")
                }
                Text(HostStrings.text("extension-help-footer")).font(.footnote).foregroundStyle(.secondary).accessibilityIdentifier("guide-last-text")
            }
        case .sitePermission:
            VStack(alignment: .leading, spacing: 14) {
                Text(HostStrings.text("all-sites-description")).foregroundStyle(.secondary).accessibilityIdentifier("guide-last-text")
            }.multilineTextAlignment(.leading)
        }
    }
}
#endif
