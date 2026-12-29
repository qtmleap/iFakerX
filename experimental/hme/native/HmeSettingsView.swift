#if IFAKERX_HME_PUBLIC || (DEBUG && IFAKERX_HME_EXPERIMENT)
import Foundation
#if canImport(UIKit)
import SwiftUI
import UIKit

struct HmeSettingsSection: View {
    #if IFAKERX_HME_PUBLIC
    private static let flavorIdentifier = "IFAKERX_HME_PUBLIC_V1"
    #else
    private static let flavorIdentifier = "IFAKERX_HME_EXPERIMENT_V1"
    #endif
    @ObservedObject var model: HmeSettingsModel
    var body: some View {
        Section {
            Toggle(HmeStrings.text("hme-switch"), isOn: Binding(get: { model.enabled }, set: { model.setEnabled($0) }))
                .disabled(!model.canEdit)
                .accessibilityIdentifier("hme-enabled")
        } footer: {
            Text(HmeStrings.text(model.errorCode == nil ? "hme-note" : model.errorCode == "unsupported" ? "hme-unsupported" : "hme-settings-error"))
                .accessibilityIdentifier(Self.flavorIdentifier)
                .foregroundStyle(HostTheme.supportingText)
        }
        .onAppear { model.reload() }
    }
}

struct HmeSettingsView: View {
    @ObservedObject var model: HmeSettingsModel
    @Environment(\.scenePhase) private var scenePhase
    @State private var adding = false
    @State private var deletingAlias: HmeCatalogEntry?
    @State private var deletingOrigin: String?
    var body: some View {
        List {
            HmeSettingsSection(model: model)
            Section {
                if model.selectedAddress == nil {
                    Text(HmeStrings.text("hme-no-addresses")).foregroundStyle(.secondary)
                }
                ForEach(model.entries, id: \.id) { entry in
                    HmeAliasRow(model: model, entry: entry, deleting: $deletingAlias)
                }
                Button(HmeStrings.text(model.entries.isEmpty ? "hme-setup" : "hme-add")) { adding = true }
                    .disabled(!model.canAddMoreAddresses)
                    .accessibilityIdentifier("hme-setup-address")
            } header: {
                Text(HmeStrings.text("hme-selected"))
            } footer: {
                Text(HmeStrings.text(model.catalogMessageKey ?? (model.isFull ? "hme-alias-limit" : model.entries.isEmpty ? "hme-scope" : "hme-alias-note")))
                    .foregroundStyle(HostTheme.supportingText)
            }
            HmeSiteRulesSection(model: model, deleting: $deletingOrigin)
        }
        .alert(HmeStrings.text("hme-alias-delete-title"), isPresented: $deletingAlias.isPresent(), presenting: deletingAlias) { entry in
            Button(HmeStrings.text("hme-cancel"), role: .cancel) {}
            Button(HmeStrings.text("hme-alias-delete"), role: .destructive) { model.remove(entry.id) }
                .accessibilityIdentifier("hme-alias-delete-confirm")
        } message: { entry in Text(entry.address) }
        .alert(HmeStrings.text("hme-excluded-delete-title"), isPresented: $deletingOrigin.isPresent(), presenting: deletingOrigin) { origin in
            Button(HmeStrings.text("hme-cancel"), role: .cancel) {}
            Button(HmeStrings.text("hme-excluded-delete"), role: .destructive) { model.removeExcludedOrigin(origin) }
                .accessibilityIdentifier("hme-excluded-delete-confirm")
        } message: { origin in Text(origin) }
        .sheet(isPresented: $adding) { HmeAppleSetupSheet(model: model, isPresented: $adding) }
        .onChange(of: model.canAddAddress) { canAdd in if !canAdd { adding = false } }
        .onChange(of: scenePhase) { phase in if phase == .active { model.reload() } }
        .navigationTitle(HmeStrings.text("hme-navigation"))
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// One saved address. A tap selects it; deleting is a swipe or long-press action.
struct HmeAliasRow: View {
    @ObservedObject var model: HmeSettingsModel
    let entry: HmeCatalogEntry
    @Binding var deleting: HmeCatalogEntry?
    private var selected: Bool { entry.id == model.selectedId }
    var body: some View {
        Button { model.select(entry.id) } label: {
            HStack {
                Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(selected ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))
                    .accessibilityHidden(true)
                Text(entry.address).multilineTextAlignment(.leading)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(entry.address)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier("hme-alias-select-\(entry.address)")
        .swipeActions(edge: .trailing, allowsFullSwipe: false) { deleteButton }
        .contextMenu { deleteButton }
    }

    private var deleteButton: some View {
        Button(role: .destructive) { deleting = entry } label: { Label(HmeStrings.text("hme-alias-delete"), systemImage: "trash") }
            .accessibilityIdentifier("hme-alias-delete-\(entry.address)")
    }
}

struct HmeAppleSetupSheet: View {
    @ObservedObject var model: HmeSettingsModel
    @Binding var isPresented: Bool
    @State private var setup: HmeSetupState
    @State private var saving = false
    @AppStorage("hostAppearance") private var appearance = HostAppearance.system.rawValue
    private var candidate: String? { setup.candidate }
    private var confirmingUse: Binding<Bool> {
        Binding(get: { setup.confirming }, set: { if !$0 { setup.dismissConfirmation() } })
    }

    init(model: HmeSettingsModel, isPresented: Binding<Bool>) {
        self.model = model
        _isPresented = isPresented
        _setup = State(initialValue: HmeSetupState(revision: model.setupRevision))
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 24) {
                    Image(systemName: "envelope").font(.system(size: 40)).foregroundStyle(.tint)
                    if let candidate {
                        Text(candidate)
                            .font(.headline)
                            .textSelection(.enabled)
                            .accessibilityIdentifier("hme-candidate-address")
                        Label(HmeStrings.text("hme-candidate-warning"), systemImage: "exclamationmark.triangle")
                            .font(.footnote).foregroundStyle(.secondary)
                            .accessibilityIdentifier("hme-candidate-warning")
                        Button(HmeStrings.text("hme-choose-again")) { restart() }
                            .disabled(saving || !model.canAddAddress)
                            .accessibilityIdentifier("hme-choose-again")
                    } else {
                        Text(HmeStrings.text("hme-guidance")).multilineTextAlignment(.center)
                        Text(HmeStrings.text("hme-avoid-personal-email"))
                            .font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
                            .accessibilityIdentifier("hme-avoid-personal-email")
                        Label(HmeStrings.text("hme-open-keyboard"), systemImage: "keyboard")
                            .foregroundStyle(.tint)
                            .padding(.vertical, 8)
                            .frame(maxWidth: .infinity)
                            .frame(minHeight: 44)
                            .allowsHitTesting(false)
                            .background {
                                HmeAppleAddressReceiver(active: model.canAddAddress) { setup.receive($0) }
                                    .id(setup.attempt)
                            }
                            .background(.quaternary, in: RoundedRectangle(cornerRadius: 10))
                        Button(HmeStrings.text("hme-retry")) { restart() }
                            .disabled(!model.canAddAddress)
                            .accessibilityIdentifier("hme-retry")
                    }
                    if let message = model.catalogMessageKey {
                        Text(HmeStrings.text(message)).foregroundStyle(.secondary)
                            .accessibilityIdentifier("hme-catalog-error")
                    }
                }
                .padding(24)
                .frame(maxWidth: 480)
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.never)
            .accessibilityIdentifier("hme-setup-scroll")
            .navigationTitle(HmeStrings.text("hme-apple-title"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(HmeStrings.text("hme-cancel")) { isPresented = false }
                        .accessibilityIdentifier("hme-cancel")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(HmeStrings.text("hme-use")) { setup.requestUse(canAdd: model.canAddAddress) }
                        .disabled(saving || !setup.canUse(canAdd: model.canAddAddress))
                        .accessibilityIdentifier("hme-use")
                }
            }
            .alert(HmeStrings.text("hme-confirm-title"), isPresented: confirmingUse) {
                Button(HmeStrings.text("hme-cancel"), role: .cancel) {}
                Button(HmeStrings.text("hme-confirm-use")) { useCandidate() }
                    .accessibilityIdentifier("hme-confirm-use")
            } message: {
                Text([candidate, HmeStrings.text("hme-confirm-message")].compactMap(\.self).joined(separator: "\n\n"))
            }
            .onChange(of: model.canAddAddress) { canAdd in setup.availabilityChanged(canAdd: canAdd) }
        }
        .tint(HostTheme.accent)
        .preferredColorScheme(HostAppearance(rawValue: appearance)?.colorScheme)
    }

    private func restart() { setup.restart(revision: model.setupRevision) }

    private func useCandidate() {
        guard !saving, let (candidate, expectedRevision) = setup.beginSave() else { return }
        saving = true
        Task {
            defer { saving = false }
            // Accepting the edit does not store it, so the sheet closes on the outcome of the write alone.
            let saved = await model.confirmed { model.addAndSelect(candidate, expectedRevision: expectedRevision) }
            setup.finishSave(saved: saved, canAdd: model.canAddAddress, revision: model.setupRevision)
            if saved { isPresented = false }
        }
    }
}

final class HmeAppleReceiverField: UITextField {
    var wantsFocus = false
    private var requestedFocus = false

    override func didMoveToWindow() {
        super.didMoveToWindow()
        requestKeyboard()
    }

    func requestKeyboard() {
        guard wantsFocus, window != nil, !requestedFocus else { return }
        requestedFocus = true
        DispatchQueue.main.async { [weak self] in
            guard let self, wantsFocus, window != nil else { return }
            if !becomeFirstResponder() { requestedFocus = false }
        }
    }

    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool { false }
    override func paste(_ sender: Any?) {}
}

struct HmeAppleAddressReceiver: UIViewRepresentable {
    let active: Bool
    let onCandidate: (String) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(onCandidate: onCandidate) }

    func makeUIView(context: Context) -> HmeAppleReceiverField {
        let field = HmeAppleReceiverField()
        field.textContentType = .emailAddress
        field.keyboardType = .emailAddress
        field.autocapitalizationType = .none
        field.autocorrectionType = .no
        field.textColor = .clear
        field.tintColor = .clear
        field.textDropDelegate = context.coordinator
        field.textDragInteraction?.isEnabled = false
        field.accessibilityIdentifier = "hme-apple-receiver"
        field.accessibilityLabel = HmeStrings.text("hme-guidance")
        field.delegate = context.coordinator
        field.addTarget(context.coordinator, action: #selector(Coordinator.changed(_:)), for: .editingChanged)
        return field
    }

    func updateUIView(_ field: HmeAppleReceiverField, context: Context) {
        context.coordinator.onCandidate = onCandidate
        field.isEnabled = active
        field.wantsFocus = active
        if active { field.requestKeyboard() } else { field.resignFirstResponder() }
    }

    static func dismantleUIView(_ field: HmeAppleReceiverField, coordinator: Coordinator) {
        field.wantsFocus = false
        field.resignFirstResponder()
        field.delegate = nil
    }

    final class Coordinator: NSObject, UITextFieldDelegate, UITextDropDelegate {
        var onCandidate: (String) -> Void
        init(onCandidate: @escaping (String) -> Void) { self.onCandidate = onCandidate }

        @objc func changed(_ field: UITextField) {
            guard field.isEnabled, let address = hmeNormalizeAddress(field.text ?? "") else { return }
            onCandidate(address)
            field.resignFirstResponder()
        }

        func textFieldDidChangeSelection(_ textField: UITextField) { changed(textField) }

        func textDroppableView(_ textDroppableView: UIView & UITextDroppable, proposalForDrop drop: UITextDropRequest) -> UITextDropProposal {
            UITextDropProposal(operation: .cancel)
        }
    }
}

/// Reports a failed reset where it was asked for. The app settings are only reset once HME is.
struct HmeResetFailureAlert: ViewModifier {
    @ObservedObject var model: HmeSettingsModel
    let retry: () -> Void

    private var presented: Binding<Bool> {
        Binding(get: { model.resetFailed }, set: { if !$0 { model.dismissResetFailure() } })
    }

    func body(content: Content) -> some View {
        content.alert(HmeStrings.text("hme-reset-failed-title"), isPresented: presented) {
            Button(HmeStrings.text("hme-cancel"), role: .cancel) {}
            Button(HmeStrings.text("hme-reset-retry")) { retry() }
                .accessibilityIdentifier("hme-reset-retry")
        } message: { Text(HmeStrings.text("hme-reset-failed-message")) }
    }
}

struct HmeSettingsLink: View {
    @ObservedObject var model: HmeSettingsModel
    let split: Bool
    var body: some View {
        Group {
            if split {
                label.tag(HostSettingsDestination.hme)
            } else {
                NavigationLink { HmeSettingsView(model: model) } label: { label }
            }
        }
        .accessibilityIdentifier("hme-settings-link")
    }

    private var label: some View {
        Label(HmeStrings.text("hme-navigation"), systemImage: "envelope")
            .lineLimit(1)
    }
}
#endif
#endif
