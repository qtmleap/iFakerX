import Foundation
#if canImport(UIKit)
import SwiftUI

struct HostKeyboardSettingsLink: View {
    let split: Bool

    var body: some View {
        if split {
            Label(HmeStrings.text("keyboard-title"), systemImage: "keyboard")
                .tag(HostSettingsDestination.keyboard)
                .accessibilityIdentifier("keyboard-settings-link")
        } else {
            NavigationLink { HostKeyboardSettingsView() } label: {
                Label(HmeStrings.text("keyboard-title"), systemImage: "keyboard")
            }.accessibilityIdentifier("keyboard-settings-link")
        }
    }
}

struct HostKeyboardSettingsView: View {
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                Text(HmeStrings.text("keyboard-summary"))
                    .font(.headline)
                VStack(alignment: .leading, spacing: 20) {
                    HostStepRow(number: 1, text: HmeStrings.text("keyboard-step-settings"))
                    HostStepRow(number: 2, text: HmeStrings.text("keyboard-step-add"))
                    HostStepRow(number: 3, text: HmeStrings.text("keyboard-step-use"))
                }
                Text(HmeStrings.text("keyboard-full-access"))
                    .foregroundStyle(.secondary)
                Button {
                    guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
                    UIApplication.shared.open(url)
                } label: {
                    Label(HmeStrings.text("keyboard-open-settings"), systemImage: "gearshape")
                }
                .buttonStyle(HostPrimaryButton())
                .frame(maxWidth: 320)
                .frame(maxWidth: .infinity)
                .accessibilityIdentifier("keyboard-open-settings")
                VStack(alignment: .leading, spacing: 12) {
                    Text(HmeStrings.text("keyboard-limitations"))
                    Text(HmeStrings.text("keyboard-whitelist-note"))
                }
                .font(.footnote)
                .foregroundStyle(.secondary)
            }
            .frame(maxWidth: 480, alignment: .leading)
            .padding(24)
            .frame(maxWidth: .infinity)
        }
        .navigationTitle(HmeStrings.text("keyboard-title"))
        .navigationBarTitleDisplayMode(.inline)
        .accessibilityIdentifier("keyboard-settings-detail")
    }
}
#endif
