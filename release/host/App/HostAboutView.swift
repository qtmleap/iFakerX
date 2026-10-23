import Foundation

#if canImport(UIKit)
import SwiftUI

struct HostAboutView: View {
    @State private var showPrivacy = false
    private var version: String {
        let info = Bundle.main.infoDictionary ?? [:]
        return "\(info["CFBundleShortVersionString"] as? String ?? "—") (\(info["CFBundleVersion"] as? String ?? "—"))"
    }
    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                Image("LargeIcon").resizable().scaledToFit().frame(width: 112, height: 112).clipShape(RoundedRectangle(cornerRadius: 24))
                Text("iFakerX").font(.largeTitle.bold())
                Text(version).foregroundStyle(.secondary).accessibilityIdentifier("app-version")
                Text(HostStrings.text("about-tagline"))
                    .font(.headline)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 480)
                Text(HostStrings.text("about-description"))
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: 480, alignment: .leading)
                    .accessibilityIdentifier("about-description")
                Button(HostStrings.text("privacy")) { showPrivacy = true }.frame(minHeight: 44).accessibilityIdentifier("privacy-link")
            }
            .frame(maxWidth: .infinity)
            .padding(32)
        }
        .navigationTitle(HostStrings.text("about"))
        .navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $showPrivacy) { HostPrivacyView() }
    }
}

private struct HostPrivacyView: View {
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            List {
                Section(HostStrings.text("privacy-no-storage")) {
                    Text(HostStrings.text("privacy-generated"))
                    Text(HostStrings.text("privacy-settings"))
                }
                Section(HostStrings.text("privacy-data")) {
                    Text(HostStrings.text("privacy-address"))
                    Text(HostStrings.text("phone-warning"))
                }
                Section(HostStrings.text("privacy-avoid")) {
                    Text(HostStrings.text("privacy-uses"))
                }
            }
            .navigationTitle(HostStrings.text("privacy"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .navigationBarTrailing) { Button(HostStrings.text("close")) { dismiss() } } }
        }
    }
}
#endif
