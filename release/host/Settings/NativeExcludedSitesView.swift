import Foundation
#if canImport(UIKit)
import SwiftUI
import UIKit

/// The row and settings revision a delete confirmation was opened for.
struct NativeSiteDeletion {
    let origin: String
    let revision: String
}

struct NativeExcludedSitesView: View {
    @ObservedObject var model: NativeSettingsModel
    @State private var deletion: NativeSiteDeletion?
    @State private var showAdd = false

    var body: some View {
        List {
            NativePolicyNotice(model: model)
            if model.canEdit, let snapshot = model.snapshot {
                Section {
                    if snapshot.policy.excludedOrigins.isEmpty { Text(HostStrings.text("excluded-empty")).foregroundStyle(.secondary) }
                    ForEach(snapshot.policy.excludedOrigins, id: \.self) { origin in
                        HStack {
                            Text(origin).textSelection(.enabled)
                            Spacer()
                            Button(role: .destructive) { deletion = NativeSiteDeletion(origin: origin, revision: snapshot.revision) } label: {
                                Image(systemName: "trash")
                            }
                            .buttonStyle(.borderless)
                            .accessibilityLabel(HostStrings.text("remove-site"))
                            .accessibilityIdentifier("excluded-delete-" + origin)
                        }
                    }
                } footer: {
                    Text(HostStrings.text("excluded-description")).accessibilityIdentifier("excluded-footer")
                }
            }
        }
        .accessibilityIdentifier("excluded-list")
        .frame(maxWidth: 640)
        .frame(maxWidth: .infinity)
        .navigationTitle(HostStrings.text("excluded-sites"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if model.canEdit {
                ToolbarItem(placement: .primaryAction) {
                    Button { showAdd = true } label: { Label(HostStrings.text("add"), systemImage: "plus") }
                        .accessibilityIdentifier("excluded-add")
                        .disabled((model.snapshot?.policy.excludedOrigins.count ?? 0) >= 100)
                }
            }
        }
        .sheet(isPresented: $showAdd) {
            NativeExcludedEditor(model: model, expectedRevision: model.snapshot?.revision)
        }
        .alert(HostStrings.text("excluded-delete-title"), isPresented: $deletion.isPresent(), presenting: deletion) { item in
            Button(HostStrings.text("cancel"), role: .cancel) {}
            Button(HostStrings.text("delete"), role: .destructive) { model.removeExcluded(item.origin, expectedRevision: item.revision) }
                .accessibilityIdentifier("excluded-delete-confirm")
        } message: { item in Text(item.origin) }
    }
}

private struct NativeExcludedEditor: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject var model: NativeSettingsModel
    @State private var expectedRevision: String?
    @State private var origin = ""

    init(model: NativeSettingsModel, expectedRevision: String?) {
        self.model = model
        _expectedRevision = State(initialValue: expectedRevision)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField(HostStrings.text("https-site"), text: $origin)
                        .textContentType(.URL).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .accessibilityIdentifier("excluded-origin")
                } footer: {
                    Text(HostStrings.text("origin-help")).font(.footnote).foregroundStyle(.secondary)
                }
                NativeInputNotice(model: model)
                NativePolicyNotice(model: model)
            }
            .onAppear { model.clearInputError() }
            .navigationTitle(HostStrings.text("add-excluded-site"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(HostStrings.text("cancel")) { dismiss() }.accessibilityIdentifier("editor-cancel")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(HostStrings.text("save")) { if model.addExcluded(origin, expectedRevision: expectedRevision) { dismiss() } }
                        .disabled(origin.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        .accessibilityIdentifier("excluded-save")
                }
            }
        }
    }
}
#endif
