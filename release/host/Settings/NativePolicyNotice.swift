import Foundation
#if canImport(UIKit)
import SwiftUI
import UIKit

struct NativeInputNotice: View {
    @ObservedObject var model: NativeSettingsModel
    var body: some View {
        if let code = model.inputErrorCode {
            Text(HostStrings.text("error-" + code)).font(.footnote).foregroundStyle(.red)
                .accessibilityIdentifier("native-input-error")
        }
    }
}

/// Keeps a rejected entry inside the footer of its field, so no form row moves.
struct NativeInputFooter: ViewModifier {
    @ObservedObject var model: NativeSettingsModel
    func body(content: Content) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            content
            NativeInputNotice(model: model)
        }
    }
}

struct NativePolicyNotice: View {
    @ObservedObject var model: NativeSettingsModel
    var showReloadButton = true
    @State private var discarding: NativeMigrationCandidate?
    var body: some View {
        if let code = model.errorCode ?? (model.isMissing ? "native-settings-absent" : nil) {
            Section {
                if showReloadButton {
                    Button(HostStrings.text("reload-settings")) { model.reload() }
                        .accessibilityIdentifier("native-reload")
                }
            } footer: {
                Label(HostStrings.text("error-" + code), systemImage: "exclamationmark.triangle")
                    .foregroundStyle(.red).accessibilityIdentifier("native-error")
            }
        }
        if model.snapshot == nil, let candidate = model.pending, model.errorCode == nil {
            Section {
                Button(HostStrings.text("import-legacy-settings")) { model.adopt(candidate, expectedRevision: model.legacyRevision) }
                    .accessibilityIdentifier("import-legacy-settings")
            } footer: {
                Text(HostStrings.text("legacy-settings-found")).accessibilityIdentifier("legacy-settings-found")
                    .foregroundStyle(HostTheme.supportingText)
            }
        }
        if model.cleanupNeeded {
            Section {
                if let candidate = model.pending {
                    Button(HostStrings.text("discard-import"), role: .destructive) { discarding = candidate }
                        .accessibilityIdentifier("discard-import")
                        .alert(HostStrings.text("discard-import"), isPresented: $discarding.isPresent(), presenting: discarding) { item in
                            Button(HostStrings.text("cancel"), role: .cancel) {}
                            Button(HostStrings.text("delete"), role: .destructive) { model.discard(item) }
                                .accessibilityIdentifier("discard-import-confirm")
                        }
                }
            } footer: {
                Text(HostStrings.text("cleanup-pending")).accessibilityIdentifier("cleanup-pending")
                    .foregroundStyle(HostTheme.supportingText)
            }
        }
    }
}

/// Reminder shown over the content after a save, so it never moves the layout below it. It closes itself after five seconds.
struct NativeReloadToast: View {
    @ObservedObject var model: NativeSettingsModel
    var body: some View {
        Group {
            if model.showsReloadNotice {
                HStack(spacing: 8) {
                    Image(systemName: "arrow.clockwise").font(.subheadline)
                        .foregroundStyle(.secondary)
                        .accessibilityHidden(true)
                    Text(HostStrings.text("reload-needed")).font(.subheadline)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .accessibilityIdentifier("reload-needed")
                    Button { model.dismissReloadNotice() } label: {
                        Image(systemName: "xmark").font(.subheadline)
                            .frame(minWidth: 44, minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(.secondary)
                    .accessibilityLabel(HostStrings.text("close"))
                    .accessibilityIdentifier("native-reload-dismiss")
                }
                .padding(.leading, 16)
                .padding(.trailing, 4)
                .padding(.vertical, 4)
                .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14))
                .shadow(color: .black.opacity(0.15), radius: 8, y: 2)
                .frame(maxWidth: 480)
                .fixedSize(horizontal: false, vertical: true)
                .transition(.opacity)
            }
        }
        .task(id: model.showsReloadNotice) {
            guard model.showsReloadNotice else { return }
            announce()
            // VoiceOver may not reach the toast in time, so it stays until it is closed.
            guard !UIAccessibility.isVoiceOverRunning else { return }
            // A cancelled wait means the toast left the screen, so the reminder stays pending.
            do { try await Task.sleep(nanoseconds: 5_000_000_000) } catch { return }
            model.dismissReloadNotice()
        }
        .animation(.easeOut(duration: 0.2), value: model.showsReloadNotice)
    }

    /// Queued, so that it does not cut off what VoiceOver says when an editor closes.
    private func announce() {
        let message = NSAttributedString(string: HostStrings.text("reload-needed"), attributes: [.accessibilitySpeechQueueAnnouncement: true])
        UIAccessibility.post(notification: .announcement, argument: message)
    }
}
#endif
