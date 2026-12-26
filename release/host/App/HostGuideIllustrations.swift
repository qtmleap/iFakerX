import Foundation

#if canImport(UIKit)
import SwiftUI

/// The app icon at a fixed size, framed so that it stays visible on dark surfaces.
struct HostAppIcon: View {
    let size: CGFloat

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: size / 4, style: .continuous)
        Image("LargeIcon").resizable().scaledToFit()
            .frame(width: size, height: size)
            .clipShape(shape)
            .overlay { shape.strokeBorder(HostTheme.brandRing) }
            .accessibilityHidden(true)
    }
}

/// The single grouped surface both guide illustrations are drawn on.
private struct GuideIllustrationCard: ViewModifier {
    func body(content: Content) -> some View {
        content
            .background(HostTheme.surface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            .dynamicTypeSize(...DynamicTypeSize.accessibility2)
    }
}

/// A signup form in Safari that iFakerX has just filled with dummy data.
struct GuideAutofillIllustration: View {
    @ScaledMetric(relativeTo: .subheadline) private var pillOverhang = 18.0

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Label("example.jp/signup", systemImage: "lock.fill")
                .font(.footnote)
                .foregroundStyle(HostTheme.supportingText)
                .lineLimit(1)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 14)
            Divider()
            field("illustration-name", value: "佐藤 健太")
            Divider().padding(.leading, 20)
            field("illustration-kana", value: "サトウ ケンタ")
            Divider().padding(.leading, 20)
            field("illustration-address", value: "〒150-0001 東京都渋谷区神宮前")
        }
        .padding(.bottom, pillOverhang + 6)
        .modifier(GuideIllustrationCard())
        .overlay(alignment: .bottom) {
            filledPill.alignmentGuide(.bottom) { $0[VerticalAlignment.center] }
        }
        .padding(.bottom, pillOverhang)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(HostStrings.text("illustration-autofill-label"))
        .accessibilityAddTraits(.isImage)
    }

    private var filledPill: some View {
        Label(HostStrings.text("illustration-filled"), systemImage: "checkmark")
            .font(.subheadline.bold())
            .foregroundStyle(.white)
            .lineLimit(1)
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            .background(HostTheme.buttonFill, in: Capsule())
            .dynamicTypeSize(...DynamicTypeSize.accessibility2)
    }

    private func field(_ key: String, value: String) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(HostStrings.text(key)).font(.footnote).foregroundStyle(HostTheme.supportingText)
            Text(value).font(.body).lineLimit(1).minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 20)
        .padding(.vertical, 10)
    }
}

/// The two Safari settings iFakerX needs, with the observed extension state below them.
struct GuideSafariSetupIllustration: View {
    let status: HostExtensionStatus
    let onRefresh: () -> Void
    @ScaledMetric(relativeTo: .body) private var iconSize = 30.0

    private static var settingsPath: String {
        if #available(iOS 18, *) { return HostStrings.text("illustration-path-new") }
        return HostStrings.text("illustration-path-old")
    }

    /// The path comes first, because VoiceOver users need the place to go and not only the picture. Commas read better than its arrows.
    private static var spokenDescription: String {
        settingsPath.replacingOccurrences(of: " › ", with: ", ") + ". " + HostStrings.text("illustration-setup-label")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            settingsRows
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Self.spokenDescription)
                .accessibilityAddTraits(.isImage)
            if HostSafariState.canCheckState {
                Divider()
                statusRow
            }
        }
        .modifier(GuideIllustrationCard())
    }

    private var settingsRows: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(Self.settingsPath)
                .font(.footnote)
                .foregroundStyle(HostTheme.supportingText)
                .padding(.horizontal, 20)
                .padding(.vertical, 14)
            Divider()
            HStack(spacing: 12) {
                HostAppIcon(size: iconSize)
                Text("iFakerX")
                Spacer(minLength: 8)
                Toggle("", isOn: .constant(true)).labelsHidden().tint(.green).allowsHitTesting(false)
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 12)
            Divider().padding(.leading, iconSize + 32)
            HStack(spacing: 12) {
                Image(systemName: "globe")
                    .font(.title2)
                    .foregroundStyle(HostTheme.accent)
                    .frame(width: iconSize)
                Text(HostStrings.text("illustration-all-sites"))
                Spacer(minLength: 8)
                Text(HostStrings.text("allow")).foregroundStyle(HostTheme.accent)
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 16)
        }
    }

    private var statusRow: some View {
        HStack(spacing: 8) {
            Image(systemName: status.homeSymbol)
                .foregroundStyle(statusTint)
                .accessibilityHidden(true)
            Text(status.title)
                .foregroundStyle(HostTheme.supportingText)
                .accessibilityIdentifier("guide-extension-status")
            Spacer(minLength: 8)
            if status == .disabled || status == .failed {
                Button(action: onRefresh) {
                    Image(systemName: "arrow.clockwise")
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.borderless)
                .accessibilityLabel(HostStrings.text("check-again"))
                .accessibilityIdentifier("guide-check-again")
            }
        }
        .font(.footnote)
        .frame(minHeight: 44)
        .padding(.leading, 20)
        .padding(.trailing, 8)
    }

    private var statusTint: Color {
        switch status {
        case .enabled: return .green
        case .disabled, .failed: return .orange
        case .checking, .unknown: return .secondary
        }
    }
}
#endif
