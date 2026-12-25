import Foundation
#if canImport(UIKit)
import SwiftUI
import UIKit

struct NativeSiteBehaviorsView: View {
    @ObservedObject var model: NativeSettingsModel
    @State private var editor: SiteEditorSelection?

    var body: some View {
        List {
            NativePolicyNotice(model: model)
            if model.canEdit, let snapshot = model.snapshot {
                Section {
                    NavigationLink { NativeDefaultsEditor(model: model) } label: {
                        Text(HostStrings.text("default-behavior"))
                    }.accessibilityIdentifier("defaults-link")
                } footer: {
                    Text(HostStrings.text("defaults-description"))
                }
                Section(HostStrings.text("site-overrides")) {
                    if snapshot.policy.siteOverrides.isEmpty { Text(HostStrings.text("site-empty")).foregroundStyle(.secondary) }
                    ForEach(snapshot.policy.siteOverrides, id: \.origin) { site in
                        HStack {
                            Button {
                                editor = SiteEditorSelection(site: site, originalOrigin: site.origin, revision: snapshot.revision)
                            } label: {
                                VStack(alignment: .leading, spacing: 5) {
                                    Text(site.origin)
                                    Text(HostStrings.text(snapshot.policy.excludedOrigins.contains(site.origin) ? "excluded-status" :
                                        !NativeSettingsModel.selectableTriggers.contains(site.trigger) ? "trigger-required" : "mode-" + site.mode))
                                        .font(.caption).foregroundStyle(.secondary)
                                }
                            }
                            .buttonStyle(.borderless).accessibilityIdentifier("site-row-" + site.origin)
                            Spacer()
                            Button(role: .destructive) { model.removeSite(site.origin, expectedRevision: snapshot.revision) } label: { Image(systemName: "trash") }
                                .buttonStyle(.borderless).accessibilityLabel(HostStrings.text("remove-site"))
                                .accessibilityIdentifier("site-delete-" + site.origin)
                        }
                    }
                    Button {
                        editor = SiteEditorSelection(site: model.newSiteOverride(origin: ""), originalOrigin: nil, revision: snapshot.revision)
                    } label: { Label(HostStrings.text("add-site"), systemImage: "plus") }
                        .accessibilityIdentifier("site-add").disabled(snapshot.policy.siteOverrides.count >= 100)
                }
            }
        }
        .navigationTitle(HostStrings.text("site-behavior"))
        .navigationBarTitleDisplayMode(.inline)
        .sheet(item: $editor) { selection in
            NativeSiteEditor(model: model, selection: selection)
        }
    }
}

private struct SiteEditorSelection: Identifiable {
    let id = UUID()
    var site: NativeSiteOverride
    let originalOrigin: String?
    let revision: String
}

private struct NativeSiteEditor: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject var model: NativeSettingsModel
    let selection: SiteEditorSelection
    @State private var site: NativeSiteOverride
    @State private var passwordPolicy: NativePasswordPolicy
    @State private var showAutoConsent = false

    init(model: NativeSettingsModel, selection: SiteEditorSelection) {
        self.model = model
        self.selection = selection
        _site = State(initialValue: selection.site)
        let inherited = model.snapshot?.policy.effectiveDefaultBehavior.passwordPolicy
        _passwordPolicy = State(initialValue: selection.site.passwordPolicy ?? inherited ?? .builtIn)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField(HostStrings.text("https-site"), text: $site.origin)
                        .textContentType(.URL).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .accessibilityIdentifier("site-origin")
                } footer: {
                    Text(HostStrings.text("origin-help")).font(.footnote).foregroundStyle(.secondary)
                }
                NativeInputNotice(model: model)
                Section {
                    Picker(HostStrings.text("trigger"), selection: $site.trigger) {
                        if !NativeSettingsModel.selectableTriggers.contains(site.trigger) {
                            Text(HostStrings.text("trigger-required")).tag(site.trigger).disabled(true)
                        }
                        ForEach(NativeSettingsModel.selectableTriggers, id: \.self) { value in Text(HostStrings.text("trigger-" + value)).tag(value) }
                    }.accessibilityIdentifier("site-trigger")
                    Picker(HostStrings.text("mode"), selection: Binding(get: { site.mode }, set: { mode in
                        if mode == "auto" { showAutoConsent = true }
                        else { site.mode = "confirm"; site.autoApproved = false }
                    })) {
                        Text(HostStrings.text("mode-confirm")).tag("confirm")
                        if NativeSettingsModel.selectableTriggers.contains(site.trigger) { Text(HostStrings.text("mode-auto")).tag("auto") }
                    }.accessibilityIdentifier("site-mode")
                    Picker(HostStrings.text("name-style"), selection: $site.nameStyle) {
                        ForEach(["any", "male", "female", "neutral"], id: \.self) { value in Text(HostStrings.text("name-" + value)).tag(value) }
                    }.accessibilityIdentifier("site-name")
                    Toggle(HostStrings.text("fill-password"), isOn: $site.fillPassword).accessibilityIdentifier("site-password")
                    Toggle(HostStrings.text("fill-phone"), isOn: $site.fillTel).accessibilityIdentifier("site-phone")
                } header: {
                    Text(HostStrings.text("filling"))
                } footer: {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(HostStrings.text("phone-warning"))
                        Text(HostStrings.text("all-profiles"))
                    }
                }
                NativePasswordPolicySection(policy: $passwordPolicy, prefix: "site")
                NativePolicyNotice(model: model)
            }
            .onAppear { model.clearInputError() }
            .navigationTitle(HostStrings.text(selection.originalOrigin == nil ? "add-site-behavior" : "edit-site-behavior"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(HostStrings.text("cancel")) { dismiss() }.accessibilityIdentifier("editor-cancel")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(HostStrings.text("save")) {
                        var saved = site
                        saved.passwordPolicy = passwordPolicy
                        if model.saveSite(saved, originalOrigin: selection.originalOrigin, expectedRevision: selection.revision) { dismiss() }
                    }.disabled(!NativeSettingsModel.selectableTriggers.contains(site.trigger) || !passwordPolicy.hasClass || site.origin.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty).accessibilityIdentifier("site-save")
                }
            }
            .alert(HostStrings.text("auto-title"), isPresented: $showAutoConsent) {
                Button(HostStrings.text("cancel"), role: .cancel) {}
                Button(HostStrings.text("allow")) { site.mode = "auto"; site.autoApproved = true }
            } message: { Text(HostStrings.text("auto-warning")) }
        }
    }
}
#endif
