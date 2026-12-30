import Foundation

#if canImport(UIKit)
import QuantumLeapAppInfo
import SwiftUI

struct HostAboutView: View {
    /// The last day, in Japan, on which the built-in phone data is used. It follows `data/phones/metadata.json`.
    private static let phoneDataExpiry = "2027-02-28"
    /// Both pages must stay identical to the URLs registered in App Store Connect.
    private static let privacyPolicyURL = URL(string: "https://qleap.jp/term/privacy_policy")
    private static let supportURL = URL(string: "https://qleap.jp/support")

    private var appVersionText: String {
        let info = AppInfo()
        return "\(info.version ?? "—") (\(info.build ?? "—"))"
    }

    var body: some View {
        List {
            Section {
                VStack(spacing: 4) {
                    HostAppIcon(size: 80).padding(.bottom, 8)
                    Text("iFakerX").font(.title2.bold())
                    Text(appVersionText).monospacedDigit().foregroundStyle(.secondary).accessibilityIdentifier("app-version")
                    Text(HostStrings.text("about-tagline"))
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                        .padding(.top, 4)
                }
                .font(.subheadline)
                .frame(maxWidth: .infinity)
                .listRowBackground(Color.clear)
            }
            Section(HostStrings.text("data-sources")) {
                sourceRow("source-postal", detail: "source-postal-detail")
                sourceRow("source-phone", detail: "source-phone-detail")
                LabeledContent(HostStrings.text("phone-data-expiry")) {
                    Text(Self.phoneDataExpiry).monospacedDigit()
                }
                .accessibilityIdentifier("phone-data-expiry")
            }
            Section {
                NavigationLink { HostPrivacyView() } label: {
                    HostRowLabel(title: HostStrings.text("privacy"), symbol: "hand.raised")
                }
                .accessibilityIdentifier("privacy-link")
                externalLink(Self.privacyPolicyURL, title: HostStrings.text("privacy-policy"), symbol: "doc.text")
                    .accessibilityIdentifier("privacy-policy-link")
                externalLink(Self.supportURL, title: HostStrings.text("support-site"), symbol: "questionmark.circle")
                    .accessibilityIdentifier("support-link")
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle(HostStrings.text("about"))
        .navigationBarTitleDisplayMode(.inline)
    }

    @ViewBuilder private func externalLink(_ url: URL?, title: String, symbol: String) -> some View {
        if let url {
            Link(destination: url) {
                HStack {
                    HostRowLabel(title: title, symbol: symbol)
                    Spacer()
                    Image(systemName: "arrow.up.right")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Color.secondary)
                        .accessibilityHidden(true)
                }
            }
        }
    }

    private func sourceRow(_ title: String, detail: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(HostStrings.text(title))
            Text(HostStrings.text(detail)).font(.footnote).foregroundStyle(HostTheme.supportingText)
        }
        .accessibilityElement(children: .combine)
    }
}

private struct HostPrivacyView: View {
    var body: some View {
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
        .listStyle(.insetGrouped)
        .navigationTitle(HostStrings.text("privacy"))
        .navigationBarTitleDisplayMode(.inline)
    }
}
#endif
