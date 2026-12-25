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
        if model.reloadNeeded || model.cleanupNeeded {
            Section {
                if model.cleanupNeeded, let candidate = model.pending {
                    Button(HostStrings.text("discard-import")) { model.discard(candidate) }
                }
            } footer: {
                VStack(alignment: .leading, spacing: 6) {
                    if model.reloadNeeded {
                        Text(HostStrings.text("reload-needed")).accessibilityIdentifier("reload-needed")
                    }
                    if model.cleanupNeeded {
                        Text(HostStrings.text("cleanup-pending")).accessibilityIdentifier("cleanup-pending")
                    }
                }
            }
        }
    }
}
#endif
