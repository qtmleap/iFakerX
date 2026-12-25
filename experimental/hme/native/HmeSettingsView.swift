import Foundation
#if canImport(Combine)
import Combine

enum HmeAvailability {
    static var supported: Bool {
        #if os(iOS)
        if #available(iOS 17.0, *) { return true }
        #endif
        return false
    }
}

enum HmeStrings {
    static func text(_ key: String, bundle: Bundle = .main) -> String {
        let language = Bundle.preferredLocalizations(from: ["en", "ja"], forPreferences: Locale.preferredLanguages).first ?? "en"
        guard let path = bundle.path(forResource: language, ofType: "lproj"), let localized = Bundle(path: path) else { return key }
        return localized.localizedString(forKey: key, value: key, table: "ExperimentalHme")
    }
}

@MainActor
final class HmeSettingsModel: ObservableObject {
    @Published private(set) var enabled = false
    @Published private(set) var canEdit = false
    @Published private(set) var errorCode: String?
    @Published private(set) var entries: [HmeCatalogEntry] = []
    @Published private(set) var selectedId: String?
    @Published private(set) var catalogErrorCode: String?
    var selectedAddress: String? { entries.first { $0.id == selectedId }?.address }
    var canAddAddress: Bool { enabled && canEdit && catalogRevision != nil }
    var setupRevision: HmeSetupRevision? {
        guard canAddAddress, let catalogRevision, let revision else { return nil }
        return HmeSetupRevision(catalog: catalogRevision, preferences: revision)
    }
    private var revision: String?
    private var catalogRevision: String?
    private let store: NativeHmeStore
    private let supported: Bool

    init(store: NativeHmeStore, supported: Bool = HmeAvailability.supported) {
        self.store = store
        self.supported = supported
        reload()
    }

    func reload() {
        guard supported else {
            enabled = false; canEdit = false; revision = nil; catalogRevision = nil
            entries = []; selectedId = nil; errorCode = "unsupported"
            return
        }
        if !apply({ try store.readCatalog() }) { entries = []; selectedId = nil; catalogRevision = nil }
        reloadPreferences()
    }

    private func reloadPreferences() {
        do {
            let value = try store.readPreferences()
            enabled = value.enabled; revision = value.revision; canEdit = true; errorCode = nil
        } catch {
            enabled = false; canEdit = false; revision = nil; errorCode = "settings-unavailable"
        }
    }

    @discardableResult
    private func apply(_ action: () throws -> HmeCatalog) -> Bool {
        do {
            let value = try action()
            entries = value.entries; selectedId = value.selectedId; catalogRevision = value.revision; catalogErrorCode = nil
            return true
        } catch let error as HmeError {
            catalogErrorCode = error.code
        } catch { catalogErrorCode = "catalog-unavailable" }
        return false
    }

    private func refreshAfterFailure() {
        let code = catalogErrorCode
        if apply({ try store.readCatalog() }) { catalogErrorCode = code }
        reloadPreferences()
    }

    func addAndSelect(_ address: String, expectedRevision: HmeSetupRevision? = nil) -> Bool {
        guard canAddAddress, let catalogRevision, let revision else { return false }
        let current = HmeSetupRevision(catalog: catalogRevision, preferences: revision)
        let pinned = expectedRevision ?? current
        // A reload may have refreshed the model while the setup stayed open.
        guard pinned == current else {
            catalogErrorCode = "settings-changed"
            return false
        }
        if apply({ try store.replaceSelectedAddress(address, expectedRevision: pinned.catalog, expectedPreferencesRevision: pinned.preferences) }) { return true }
        if catalogErrorCode != "invalid-address" { refreshAfterFailure() }
        return false
    }

    func select(_ id: String) {
        guard supported, !apply({ try store.select(id) }) else { return }
        refreshAfterFailure()
    }

    func remove(_ id: String) {
        guard supported, !apply({ try store.remove(id) }) else { return }
        refreshAfterFailure()
    }

    func setEnabled(_ value: Bool) {
        guard canEdit, let revision else { return }
        do {
            let saved = try store.setEnabled(value, expectedRevision: revision)
            self.revision = saved.revision; enabled = saved.enabled; errorCode = nil
        } catch {
            reload()
            errorCode = "settings-unavailable"
            canEdit = false
        }
    }
}

#if canImport(UIKit)
import SwiftUI
import UIKit

struct HmeSettingsSection: View {
    @ObservedObject var model: HmeSettingsModel
    var body: some View {
        Section {
            Toggle(HmeStrings.text("hme-switch"), isOn: Binding(get: { model.enabled }, set: { model.setEnabled($0) }))
                .disabled(!model.canEdit)
                .accessibilityIdentifier("hme-enabled")
        } footer: {
            Text(HmeStrings.text(model.errorCode == nil ? "hme-note" : model.errorCode == "unsupported" ? "hme-unsupported" : "hme-settings-error"))
                .accessibilityIdentifier("IFAKERX_HME_EXPERIMENT_V1")
        }
        .onAppear { model.reload() }
    }
}

struct HmeSettingsView: View {
    @ObservedObject var model: HmeSettingsModel
    @Environment(\.scenePhase) private var scenePhase
    @State private var adding = false
    var body: some View {
        List {
            HmeSettingsSection(model: model)
            Section {
                if let address = model.selectedAddress {
                    Text(address)
                        .textSelection(.enabled)
                        .accessibilityIdentifier("hme-selected-address")
                } else {
                    Text(HmeStrings.text("hme-no-addresses")).foregroundStyle(.secondary)
                }
                Button(HmeStrings.text(model.selectedAddress == nil ? "hme-setup" : "hme-change")) { adding = true }
                    .disabled(!model.canAddAddress)
                    .accessibilityIdentifier("hme-setup-address")
            } header: {
                Text(HmeStrings.text("hme-selected"))
            } footer: {
                if let code = model.catalogErrorCode {
                    Text(HmeStrings.text(code == "invalid-address" ? "hme-invalid-address" : "hme-catalog-error"))
                } else {
                    Text(HmeStrings.text("hme-scope"))
                }
            }
        }
        .sheet(isPresented: $adding) { HmeAppleSetupSheet(model: model, isPresented: $adding) }
        .onChange(of: model.canAddAddress) { canAdd in if !canAdd { adding = false } }
        .onChange(of: scenePhase) { phase in if phase == .active { model.reload() } }
        .navigationTitle(HmeStrings.text("hme-navigation"))
        .navigationBarTitleDisplayMode(.inline)
    }
}

struct HmeAppleSetupSheet: View {
    @ObservedObject var model: HmeSettingsModel
    @Binding var isPresented: Bool
    @State private var setup: HmeSetupState
    private var candidate: String? { setup.candidate }
    private var confirmingUse: Binding<Bool> {
        Binding(get: { setup.confirming }, set: { if !$0 { setup.dismissConfirmation() } })
    }

    init(model: HmeSettingsModel, isPresented: Binding<Bool>) {
        self.model = model
        self._isPresented = isPresented
        self._setup = State(initialValue: HmeSetupState(revision: model.setupRevision))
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
                            .disabled(!model.canAddAddress)
                            .accessibilityIdentifier("hme-choose-again")
                    } else {
                        Text(HmeStrings.text("hme-guidance")).multilineTextAlignment(.center)
                        Text(HmeStrings.text("hme-avoid-personal-email"))
                            .font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
                            .accessibilityIdentifier("hme-avoid-personal-email")
                        ZStack {
                            HmeAppleAddressReceiver(active: model.canAddAddress) { setup.receive($0) }
                                .id(setup.attempt)
                            Label(HmeStrings.text("hme-open-keyboard"), systemImage: "keyboard")
                                .foregroundStyle(.tint)
                                .allowsHitTesting(false)
                        }
                        .frame(height: 44)
                        .background(.quaternary, in: RoundedRectangle(cornerRadius: 10))
                        Button(HmeStrings.text("hme-retry")) { restart() }
                            .disabled(!model.canAddAddress)
                            .accessibilityIdentifier("hme-retry")
                        Text(HmeStrings.text("hme-no-suggestion"))
                            .font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    }
                    if model.catalogErrorCode != nil {
                        Text(HmeStrings.text("hme-catalog-error")).foregroundStyle(.secondary)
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
                        .disabled(!setup.canUse(canAdd: model.canAddAddress))
                        .accessibilityIdentifier("hme-use")
                }
            }
            .alert(HmeStrings.text("hme-confirm-title"), isPresented: confirmingUse) {
                Button(HmeStrings.text("hme-cancel"), role: .cancel) {}
                Button(HmeStrings.text("hme-confirm-use")) { useCandidate() }
                    .accessibilityIdentifier("hme-confirm-use")
            } message: {
                Text([candidate, HmeStrings.text("hme-confirm-message")].compactMap { $0 }.joined(separator: "\n\n"))
            }
            .onChange(of: model.canAddAddress) { canAdd in setup.availabilityChanged(canAdd: canAdd) }
        }
    }

    private func restart() { setup.restart(revision: model.setupRevision) }

    private func useCandidate() {
        guard let (candidate, expectedRevision) = setup.beginSave() else { return }
        let saved = model.addAndSelect(candidate, expectedRevision: expectedRevision)
        setup.finishSave(saved: saved, canAdd: model.canAddAddress, revision: model.setupRevision)
        if saved { isPresented = false }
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
            guard let self, self.wantsFocus, self.window != nil else { return }
            if !self.becomeFirstResponder() { self.requestedFocus = false }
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
