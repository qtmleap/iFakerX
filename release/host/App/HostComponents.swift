import Foundation

#if canImport(UIKit)
import SwiftUI

extension HostAppearance {
    var colorScheme: ColorScheme? {
        switch self {
        case .system: return nil
        case .light: return .light
        case .dark: return .dark
        }
    }
}
import SafariServices

extension Binding {
    /// Drives an alert from optional state: shown while a value is present, cleared when dismissed.
    func isPresent<Wrapped>() -> Binding<Bool> where Value == Wrapped? {
        Binding<Bool>(get: { wrappedValue != nil }, set: { if !$0 { wrappedValue = nil } })
    }
}

struct HostPrimaryButton: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .hostButtonShape(fill: isEnabled ? AnyShapeStyle(HostTheme.buttonFill) : AnyShapeStyle(.quaternary))
            .foregroundStyle(isEnabled ? AnyShapeStyle(.white) : AnyShapeStyle(.secondary))
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}

/// The quiet counterpart of `HostPrimaryButton`, with the same size so that swapping them does not move the layout.
struct HostSecondaryButton: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .hostButtonShape(fill: AnyShapeStyle(HostTheme.accent.opacity(0.12)))
            .foregroundStyle(HostTheme.accent)
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}

private extension View {
    func hostButtonShape(fill: AnyShapeStyle) -> some View {
        font(.headline)
            .multilineTextAlignment(.center)
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, minHeight: 52)
            .background(fill, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .contentShape(Rectangle())
    }
}

/// A list row label: primary text with a brand-colored symbol, also inside tinted buttons.
struct HostRowLabel: View {
    let title: String
    let symbol: String
    /// A selected sidebar row takes its colors from the system, which keeps them legible on the selection fill.
    var selected = false
    var body: some View {
        if selected {
            Label(title, systemImage: symbol)
        } else {
            Label {
                // The hierarchical `.primary` would resolve to the tint inside a button.
                Text(title).foregroundStyle(Color.primary)
            } icon: {
                Image(systemName: symbol).foregroundStyle(HostTheme.accent)
            }
        }
    }
}

struct HostStepRow: View {
    let number: Int
    let text: String
    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            Text("\(number)").font(.subheadline.bold())
                .frame(minWidth: 28, minHeight: 28)
                .background(HostTheme.accent.opacity(0.12), in: Circle())
                .foregroundStyle(HostTheme.accent)
            Text(text).frame(maxWidth: .infinity, alignment: .leading).padding(.top, 2)
        }.accessibilityElement(children: .combine)
    }
}

struct HostSettingsHelp: View {
    @AppStorage("hostAppearance") private var appearance = HostAppearance.system.rawValue
    @Environment(\.dismiss) private var dismiss
    static var buttonTitle: String {
        if #available(iOS 26.2, *) { return HostStrings.text("open-safari-settings") }
        return HostStrings.text("view-settings-guide")
    }
    static var settingsPath: String {
        if #available(iOS 18, *) { return HostStrings.text("settings-path-new") }
        return HostStrings.text("settings-path-old")
    }
    var body: some View {
        NavigationStack {
            List {
                HostStepRow(number: 1, text: HostStrings.text("open-settings-app"))
                HostStepRow(number: 2, text: Self.settingsPath)
                HostStepRow(number: 3, text: HostStrings.text("turn-on-ifakerx"))
                HostStepRow(number: 4, text: HostStrings.text("extension-help-footer"))
            }
            .navigationTitle(HostStrings.text("enable-extension"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .navigationBarTrailing) { Button(HostStrings.text("close")) { dismiss() }.accessibilityIdentifier("settings-help-close") } }
        }
        .tint(HostTheme.accent)
        .preferredColorScheme(HostAppearance(rawValue: appearance)?.colorScheme)
    }
}
#endif
