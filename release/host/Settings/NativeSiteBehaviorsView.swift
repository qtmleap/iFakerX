import Foundation
#if canImport(UIKit)
import SwiftUI
import UIKit

struct NativeSiteBehaviorsView: View {
    @ObservedObject var model: NativeSettingsModel
    @State private var editor: SiteEditorSelection?
    @State private var deletion: NativeSiteDeletion?
    @State private var searchText = ""

    var body: some View {
        List {
            NativePolicyNotice(model: model)
            if model.canEdit, let snapshot = model.snapshot {
                let sites = snapshot.policy.siteOverrides.filter { NativeSiteSearch.matches($0.origin, query: searchText) }
                Section {
                    NavigationLink { NativeDefaultsEditor(model: model) } label: {
                        Text(HostStrings.text("default-behavior"))
                    }.accessibilityIdentifier("defaults-link")
                } footer: {
                    Text(HostStrings.text("defaults-description"))
                }
                Section(HostStrings.text("site-overrides")) {
                    if snapshot.policy.siteOverrides.isEmpty {
                        Text(HostStrings.text("site-empty")).foregroundStyle(.secondary)
                    } else if sites.isEmpty {
                        NativeSearchEmptyState(query: searchText)
                    }
                    ForEach(sites, id: \.origin) { site in
                        Button {
                            editor = SiteEditorSelection(site: site, originalOrigin: site.origin, revision: snapshot.revision)
                        } label: {
                            siteLabel(site, excluded: snapshot.policy.excludedOrigins.contains(site.origin))
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("site-row-" + site.origin)
                        .swipeActions(edge: .trailing, allowsFullSwipe: false) { deleteButton(site.origin, snapshot: snapshot) }
                        .contextMenu { deleteButton(site.origin, snapshot: snapshot) }
                    }
                }
            }
        }
        .searchable(text: $searchText)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .navigationTitle(HostStrings.text("site-behavior"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if model.canEdit, let snapshot = model.snapshot {
                ToolbarItem(placement: .primaryAction) {
                    Button {
                        editor = SiteEditorSelection(site: model.newSiteOverride(origin: ""), originalOrigin: nil, revision: snapshot.revision)
                    } label: { Label(HostStrings.text("add-site"), systemImage: "plus") }
                        .accessibilityIdentifier("site-add")
                        .disabled(snapshot.policy.siteOverrides.count >= 100)
                }
            }
        }
        .sheet(item: $editor) { selection in
            NativeSiteEditor(model: model, selection: selection)
        }
        .alert(HostStrings.text("site-delete-title"), isPresented: $deletion.isPresent(), presenting: deletion) { item in
            Button(HostStrings.text("cancel"), role: .cancel) {}
            Button(HostStrings.text("delete"), role: .destructive) { model.removeSite(item.origin, expectedRevision: item.revision) }
                .accessibilityIdentifier("site-delete-confirm")
        } message: { item in Text(item.origin) }
    }

    private func siteLabel(_ site: NativeSiteOverride, excluded: Bool) -> some View {
        let status = excluded ? "excluded-status" :
            !NativeSettingsModel.selectableTriggers.contains(site.trigger) ? "trigger-required" : "mode-" + site.mode
        return HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 4) {
                Text(site.origin).foregroundStyle(.primary)
                Text(HostStrings.text(status)).font(.caption).foregroundStyle(.secondary)
            }
            .multilineTextAlignment(.leading)
            Spacer()
            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
                .accessibilityHidden(true)
        }
        .contentShape(Rectangle())
    }

    private func deleteButton(_ origin: String, snapshot: NativePolicySnapshot) -> some View {
        Button(role: .destructive) { deletion = NativeSiteDeletion(origin: origin, revision: snapshot.revision) } label: {
            Label(HostStrings.text("delete"), systemImage: "trash")
        }
        .accessibilityIdentifier("site-delete-" + origin)
    }
}

private struct SiteEditorSelection: Identifiable {
    let id = UUID()
    var site: NativeSiteOverride
    let originalOrigin: String?
    let revision: String
}

private struct AutoConsentRequest {
    /// The normalized site named in the alert, or nil while the entered URL is not valid.
    let origin: String?
    let savesOnApproval: Bool
}

private struct NativeSiteEditor: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject var model: NativeSettingsModel
    let selection: SiteEditorSelection
    @State private var site: NativeSiteOverride
    @State private var passwordPolicy: NativePasswordPolicy
    @State private var initialPasswordPolicy: NativePasswordPolicy
    @State private var consent: AutoConsentRequest?
    /// The site named when automatic filling was allowed. Empty when no valid site was named, which matches no site.
    @State private var approvedOrigin: String?

    init(model: NativeSettingsModel, selection: SiteEditorSelection) {
        self.model = model
        self.selection = selection
        _site = State(initialValue: selection.site)
        let inherited = model.snapshot?.policy.effectiveDefaultBehavior.passwordPolicy
        let policy = selection.site.passwordPolicy ?? inherited ?? .builtIn
        _passwordPolicy = State(initialValue: policy)
        _initialPasswordPolicy = State(initialValue: policy)
    }

    private var hasUnsavedChanges: Bool { site != selection.site || passwordPolicy != initialPasswordPolicy }

    /// The password classes count only while their section is shown.
    private var canSave: Bool {
        NativeSettingsModel.selectableTriggers.contains(site.trigger) && (!site.fillPassword || passwordPolicy.hasClass)
            && !site.origin.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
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
                        .modifier(NativeInputFooter(model: model))
                }
                Section {
                    Picker(HostStrings.text("trigger"), selection: $site.trigger) {
                        if !NativeSettingsModel.selectableTriggers.contains(site.trigger) {
                            Text(HostStrings.text("trigger-required")).tag(site.trigger).disabled(true)
                        }
                        ForEach(NativeSettingsModel.selectableTriggers, id: \.self) { value in Text(HostStrings.text("trigger-" + value)).tag(value) }
                    }.accessibilityIdentifier("site-trigger")
                    Picker(HostStrings.text("mode"), selection: Binding(get: { site.mode }, set: { mode in
                        if mode == "auto" { requestConsent(savesOnApproval: false) }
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
                if site.fillPassword {
                    NativePasswordPolicySection(policy: $passwordPolicy, prefix: "site")
                }
                NativePolicyNotice(model: model)
            }
            .animation(.default, value: site.fillPassword)
            .onAppear { model.clearInputError() }
            .navigationTitle(HostStrings.text(selection.originalOrigin == nil ? "add-site-behavior" : "edit-site-behavior"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(HostStrings.text("cancel")) { dismiss() }.accessibilityIdentifier("editor-cancel")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(HostStrings.text("save")) { save() }
                        .disabled(!canSave)
                        .accessibilityIdentifier("site-save")
                }
            }
            .alert(HostStrings.text("auto-title"), isPresented: $consent.isPresent(), presenting: consent) { request in
                Button(HostStrings.text("cancel"), role: .cancel) {}
                Button(HostStrings.text("allow")) {
                    site.mode = "auto"
                    site.autoApproved = true
                    approvedOrigin = request.origin ?? ""
                    if request.savesOnApproval { save() }
                }
            } message: { request in
                Text([request.origin, HostStrings.text("auto-warning")].compactMap(\.self).joined(separator: "\n\n"))
            }
        }
        .interactiveDismissDisabled(hasUnsavedChanges)
        .tint(HostTheme.accent)
    }

    private func requestConsent(savesOnApproval: Bool) {
        let origin = try? NativeOrigin.normalize(NativeOrigin.addingDefaultScheme(site.origin))
        consent = AutoConsentRequest(origin: origin, savesOnApproval: savesOnApproval)
    }

    private func save() {
        var saved = site
        saved.origin = NativeOrigin.addingDefaultScheme(site.origin)
        // An unusable policy can only be left behind in the collapsed section, where it must not fail the save.
        saved.passwordPolicy = passwordPolicy.hasClass ? passwordPolicy : initialPasswordPolicy
        if model.saveSite(saved, originalOrigin: selection.originalOrigin, expectedRevision: selection.revision, approvedOrigin: approvedOrigin) {
            dismiss()
        } else if model.inputErrorCode == NativeSettingsModel.approvalNeededCode {
            model.clearInputError()
            requestConsent(savesOnApproval: true)
        }
    }
}
#endif
