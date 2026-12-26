import Foundation
#if canImport(UIKit)
import SwiftUI
import UIKit

struct NativeInputNotice: View {
    @ObservedObject var model: NativeSettingsModel
    var body: some View {
        if let code = model.inputErrorCode {
            Section {} footer: {
                Label(HostStrings.text("error-" + code), systemImage: "exclamationmark.triangle")
                    .foregroundStyle(.red).accessibilityIdentifier("native-input-error")
            }
        }
    }
}

struct NativePolicyNotice: View {
    @ObservedObject var model: NativeSettingsModel
    var body: some View {
        if let code = model.errorCode ?? (model.isMissing ? "native-settings-absent" : nil) {
            Section {
                Button(HostStrings.text("reload-settings")) { model.reload() }
                    .accessibilityIdentifier("native-reload")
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
            }
        }
        if model.cleanupNeeded {
            Section {
                if let candidate = model.pending {
                    Button(HostStrings.text("discard-import")) { model.discard(candidate) }
                }
            } footer: {
                Text(HostStrings.text("cleanup-pending")).accessibilityIdentifier("cleanup-pending")
            }
        }
    }
}

/// Reminder shown over the content after a save, so it never moves the layout below it. It stays until dismissed.
struct NativeReloadToast: View {
    @ObservedObject var model: NativeSettingsModel
    var body: some View {
        Group {
            if model.showsReloadNotice {
                HStack(spacing: 4) {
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
        .animation(.easeOut(duration: 0.2), value: model.showsReloadNotice)
    }
}
#endif
