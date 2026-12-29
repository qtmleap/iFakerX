#if IFAKERX_HME_PUBLIC || (DEBUG && IFAKERX_HME_EXPERIMENT)
import Foundation
#if canImport(UIKit)
import SwiftUI
import UIKit

/// Sites where dummy data is filled without the selected address.
struct HmeSiteRulesSection: View {
    @ObservedObject var model: HmeSettingsModel
    @Binding var deleting: String?
    @State private var adding = false
    var body: some View {
        Section {
            if model.excludedOrigins.isEmpty && model.siteRulesErrorCode == nil {
                Text(HmeStrings.text("hme-excluded-empty")).foregroundStyle(.secondary)
                    .accessibilityIdentifier("hme-excluded-empty")
            }
            ForEach(model.excludedOrigins, id: \.self) { origin in
                Text(origin)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
                    .swipeActions(edge: .trailing, allowsFullSwipe: false) { deleteButton(origin) }
                    .contextMenu { deleteButton(origin) }
            }
            Button(HmeStrings.text("hme-excluded-add")) { adding = true }
                .disabled(!model.canEditSiteRules || model.excludedOrigins.count >= NativeHmeStore.maxExcludedOrigins)
                .accessibilityIdentifier("hme-excluded-add")
                .sheet(isPresented: $adding) { HmeSiteRuleAddSheet(model: model, isPresented: $adding) }
        } header: {
            Text(HmeStrings.text("hme-excluded-title"))
        } footer: {
            if model.siteRulesErrorCode != nil { HmeSiteRulesError(model: model) }
            else { Text(HmeStrings.text("hme-excluded-note")).foregroundStyle(HostTheme.supportingText) }
        }
    }

    private func deleteButton(_ origin: String) -> some View {
        Button(role: .destructive) { deleting = origin } label: { Label(HmeStrings.text("hme-excluded-delete"), systemImage: "trash") }
            .accessibilityIdentifier("hme-excluded-delete-\(origin)")
    }
}

private struct HmeSiteRulesError: View {
    @ObservedObject var model: HmeSettingsModel
    var body: some View {
        if let code = model.siteRulesErrorCode {
            Label(HmeStrings.text(code == "settings-changed" ? "hme-excluded-changed" : "hme-excluded-error"), systemImage: "exclamationmark.triangle")
                .foregroundStyle(.red)
                .accessibilityIdentifier("hme-excluded-error")
        }
    }
}

struct HmeSiteRuleAddSheet: View {
    @ObservedObject var model: HmeSettingsModel
    @Binding var isPresented: Bool
    @State private var origin = ""
    @State private var saving = false
    @AppStorage("hostAppearance") private var appearance = HostAppearance.system.rawValue
    private var inputMessageKey: String? {
        guard let code = model.siteRulesInputErrorCode else { return nil }
        return ["duplicate-origin": "hme-excluded-duplicate", "site-limit": "hme-excluded-limit"][code] ?? "hme-excluded-invalid"
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField(HmeStrings.text("hme-excluded-origin"), text: $origin)
                        .textContentType(.URL).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .accessibilityIdentifier("hme-excluded-origin")
                } footer: {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(HmeStrings.text("hme-excluded-help")).foregroundStyle(HostTheme.supportingText)
                        if let inputMessageKey {
                            Label(HmeStrings.text(inputMessageKey), systemImage: "exclamationmark.triangle")
                                .foregroundStyle(.red)
                                .accessibilityIdentifier("hme-excluded-input-error")
                        }
                        HmeSiteRulesError(model: model)
                    }
                }
            }
            .disabled(saving)
            .onAppear { model.clearSiteRulesInputError() }
            .onChange(of: origin) { _ in model.clearSiteRulesInputError() }
            .navigationTitle(HmeStrings.text("hme-excluded-add"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(HmeStrings.text("hme-cancel")) { isPresented = false }
                        .accessibilityIdentifier("hme-excluded-cancel")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(HmeStrings.text("hme-excluded-save")) { save() }
                        .disabled(saving || !model.canEditSiteRules || origin.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        .accessibilityIdentifier("hme-excluded-save")
                }
            }
        }
        .tint(HostTheme.accent)
        .preferredColorScheme(HostAppearance(rawValue: appearance)?.colorScheme)
    }

    private func save() {
        guard !saving else { return }
        saving = true
        let normalized = NativeOrigin.addingDefaultScheme(origin)
        Task {
            defer { saving = false }
            if await model.confirmed({ model.addExcludedOrigin(normalized) }) { isPresented = false }
        }
    }
}
#endif
#endif
