import Foundation

/// What newer settings hold for a rule that is open in the editor. The typed draft is kept either way.
struct NativeSiteRebase {
    /// The latest stored rule. Nil for a new rule and for one removed meanwhile.
    let stored: NativeSiteOverride?
    let removed: Bool
    /// The latest settings no longer allow automatic filling for this draft, so it has to be allowed again.
    let revokesApproval: Bool

    init(policy: NativePolicy, originalOrigin: String?) {
        let stored = originalOrigin.flatMap { origin in policy.siteOverrides.first { $0.origin == origin } }
        let defaults = policy.effectiveDefaultBehavior
        let allowed = originalOrigin == nil
            ? defaults.mode == "auto" && defaults.autoApproved
            : stored?.mode == "auto" && stored?.autoApproved == true
        self.stored = stored
        removed = originalOrigin != nil && stored == nil
        revokesApproval = !allowed
    }
}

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
                    Text(HostStrings.text("defaults-description")).foregroundStyle(HostTheme.supportingText)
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
        .modifier(NativeSiteSearchable(text: $searchText, hasSites: model.snapshot?.policy.siteOverrides.isEmpty == false))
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
    /// The stored rule, its origin and the settings revision that the draft is saved against. A reload moves them forward.
    @State private var baseline: NativeSiteOverride
    @State private var originalOrigin: String?
    @State private var expectedRevision: String
    @State private var conflictKey: String?
    @State private var consent: AutoConsentRequest?
    /// The site named when automatic filling was allowed. Empty when no valid site was named, which matches no site.
    @State private var approvedOrigin: String?
    @State private var saving = false

    init(model: NativeSettingsModel, selection: SiteEditorSelection) {
        self.model = model
        self.selection = selection
        _site = State(initialValue: selection.site)
        let inherited = model.snapshot?.policy.effectiveDefaultBehavior.passwordPolicy
        let policy = selection.site.passwordPolicy ?? inherited ?? .builtIn
        _passwordPolicy = State(initialValue: policy)
        _initialPasswordPolicy = State(initialValue: policy)
        _baseline = State(initialValue: selection.site)
        _originalOrigin = State(initialValue: selection.originalOrigin)
        _expectedRevision = State(initialValue: selection.revision)
    }

    private var hasUnsavedChanges: Bool { site != baseline || passwordPolicy != initialPasswordPolicy }

    /// The password classes count only while their section is shown.
    private var canSave: Bool {
        NativeSettingsModel.selectableTriggers.contains(site.trigger) && (!site.fillPassword || passwordPolicy.hasClass)
            && !site.origin.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        NavigationStack {
            Form {
                if let conflictKey {
                    Section {} footer: {
                        Label(HostStrings.text(conflictKey), systemImage: "exclamationmark.triangle")
                            .foregroundStyle(HostTheme.supportingText)
                            .accessibilityIdentifier("site-conflict")
                    }
                }
                Section {
                    TextField(HostStrings.text("https-site"), text: $site.origin)
                        .textContentType(.URL).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .accessibilityIdentifier("site-origin")
                } footer: {
                    Text(HostStrings.text("origin-help")).font(.footnote).foregroundStyle(HostTheme.supportingText)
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
                    .foregroundStyle(HostTheme.supportingText)
                }
                if site.fillPassword {
                    NativePasswordPolicySection(policy: $passwordPolicy, prefix: "site")
                }
                NativePolicyNotice(model: model)
            }
            .disabled(saving)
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
                        .disabled(saving || !canSave)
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
        .onChange(of: model.canEdit ? model.snapshot?.revision : nil) { rebase(to: $0) }
    }

    /// After a reload the draft is saved against the latest settings. An untouched draft takes the newer rule.
    private func rebase(to revision: String?) {
        guard let revision, revision != expectedRevision, let policy = model.snapshot?.policy else { return }
        expectedRevision = revision
        let latest = NativeSiteRebase(policy: policy, originalOrigin: originalOrigin)
        if latest.revokesApproval, approvedOrigin == nil { approvedOrigin = "" }
        if latest.removed {
            originalOrigin = nil
            conflictKey = "site-removed-elsewhere"
        } else if let stored = latest.stored {
            let untouched = !hasUnsavedChanges
            if passwordPolicy == initialPasswordPolicy {
                passwordPolicy = stored.passwordPolicy ?? policy.effectiveDefaultBehavior.passwordPolicy ?? .builtIn
                initialPasswordPolicy = passwordPolicy
            }
            if untouched { site = stored }
            else if stored != baseline { conflictKey = "site-changed-elsewhere" }
            baseline = stored
        }
    }

    private func requestConsent(savesOnApproval: Bool) {
        let origin = try? NativeOrigin.normalize(NativeOrigin.addingDefaultScheme(site.origin))
        consent = AutoConsentRequest(origin: origin, savesOnApproval: savesOnApproval)
    }

    private func save() {
        // A delayed save closes the editor, so the draft stays fixed until the outcome is known.
        guard !saving else { return }
        saving = true
        var saved = site
        saved.origin = NativeOrigin.addingDefaultScheme(site.origin)
        // An unusable policy can only be left behind in the collapsed section, where it must not fail the save.
        saved.passwordPolicy = passwordPolicy.hasClass ? passwordPolicy : initialPasswordPolicy
        Task {
            defer { saving = false }
            if await model.confirmed({
                model.saveSite(saved, originalOrigin: originalOrigin, expectedRevision: expectedRevision, approvedOrigin: approvedOrigin)
            }) {
                // This save is not a change made elsewhere, so the closing sheet must not report one.
                expectedRevision = model.snapshot?.revision ?? expectedRevision
                dismiss()
            } else if model.inputErrorCode == NativeSettingsModel.approvalNeededCode {
                model.clearInputError()
                requestConsent(savesOnApproval: true)
            }
        }
    }
}
#endif
