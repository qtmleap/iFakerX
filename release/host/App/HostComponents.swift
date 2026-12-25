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
            .font(.headline)
            .frame(maxWidth: .infinity, minHeight: 52)
            .background(Color.accentColor.opacity(configuration.isPressed ? 0.7 : 1))
            .foregroundStyle(.white)
            .clipShape(RoundedRectangle(cornerRadius: 14))
            .opacity(isEnabled ? 1 : 0.4)
    }
}

struct HostStepRow: View {
    let number: Int
    let text: String
    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            Text("\(number)").font(.subheadline.bold())
                .frame(minWidth: 28, minHeight: 28)
                .background(Color.accentColor.opacity(0.12), in: Circle())
                .foregroundStyle(Color.accentColor)
            Text(text).frame(maxWidth: .infinity, alignment: .leading).padding(.top, 2)
        }.accessibilityElement(children: .combine)
    }
}

struct HostSettingsHelp: View {
    @AppStorage("hostAppearance") private var appearance = HostAppearance.system.rawValue
    @Environment(\.dismiss) private var dismiss
    static var buttonTitle: String {
        if #available(iOS 26.2, *) { return HostStrings.text("open-settings") }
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
        .preferredColorScheme(HostAppearance(rawValue: appearance)?.colorScheme)
    }
}
#endif
