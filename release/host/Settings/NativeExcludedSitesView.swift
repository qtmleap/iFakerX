import Foundation
#if canImport(UIKit)
import SwiftUI
import UIKit

/// The row and settings revision a delete confirmation was opened for.
struct NativeSiteDeletion {
    let origin: String
    let revision: String
}

extension NativeOrigin {
    /// A bare domain gets `https://`. A typed scheme is kept, so `http://` and other URLs are still refused.
    static func addingDefaultScheme(_ input: String) -> String {
        let trimmed = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return trimmed }
        if let scheme = trimmed.range(of: "://"), !trimmed[..<scheme.lowerBound].contains(where: { "/?#".contains($0) }) { return trimmed }
        return "https://" + trimmed
    }
}

enum NativeSiteSearch {
    static func matches(_ origin: String, query: String) -> Bool {
        let query = query.trimmingCharacters(in: .whitespacesAndNewlines)
        return query.isEmpty || origin.localizedCaseInsensitiveContains(query)
    }
}

/// Shown in place of the rows when a search matches no site.
struct NativeSearchEmptyState: View {
    let query: String

    var body: some View {
        Group {
            if #available(iOS 17.0, *) {
                ContentUnavailableView.search(text: query)
            } else {
                VStack(spacing: 8) {
                    Image(systemName: "magnifyingglass").font(.largeTitle).accessibilityHidden(true)
                    Text(query).font(.headline).multilineTextAlignment(.center)
                }
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 24)
            }
        }
        .listRowBackground(Color.clear)
    }
}

/// An empty list gets no search field, which would otherwise take room in the detail bar on iPad.
struct NativeSiteSearchable: ViewModifier {
    @Binding var text: String
    let hasSites: Bool

    func body(content: Content) -> some View {
        if hasSites || !text.isEmpty { content.searchable(text: $text) }
        else { content }
    }
}

struct NativeExcludedSitesView: View {
    @ObservedObject var model: NativeSettingsModel
    @State private var deletion: NativeSiteDeletion?
    @State private var showAdd = false
    @State private var searchText = ""

    var body: some View {
        List {
            NativePolicyNotice(model: model)
            if model.canEdit, let snapshot = model.snapshot {
                let origins = snapshot.policy.excludedOrigins.filter { NativeSiteSearch.matches($0, query: searchText) }
                Section {
                    if snapshot.policy.excludedOrigins.isEmpty {
                        emptyState
                    } else if origins.isEmpty {
                        NativeSearchEmptyState(query: searchText)
                    }
                    ForEach(origins, id: \.self) { origin in
                        Text(origin)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .contentShape(Rectangle())
                            .swipeActions(edge: .trailing, allowsFullSwipe: false) { deleteButton(origin, snapshot: snapshot) }
                            .contextMenu { deleteButton(origin, snapshot: snapshot) }
                    }
                } footer: {
                    Text(HostStrings.text("excluded-description")).accessibilityIdentifier("excluded-footer")
                        .foregroundStyle(HostTheme.supportingText)
                }
            }
        }
        .accessibilityIdentifier("excluded-list")
        .modifier(NativeSiteSearchable(text: $searchText, hasSites: model.snapshot?.policy.excludedOrigins.isEmpty == false))
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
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

    private func deleteButton(_ origin: String, snapshot: NativePolicySnapshot) -> some View {
        Button(role: .destructive) { deletion = NativeSiteDeletion(origin: origin, revision: snapshot.revision) } label: {
            Label(HostStrings.text("delete"), systemImage: "trash")
        }
        .accessibilityIdentifier("excluded-delete-" + origin)
    }

    private var emptyState: some View {
        Group {
            if #available(iOS 17.0, *) {
                ContentUnavailableView {
                    Label(HostStrings.text("excluded-empty"), systemImage: "globe")
                } actions: {
                    emptyAddButton
                }
            } else {
                VStack(spacing: 12) {
                    Image(systemName: "globe").font(.largeTitle).foregroundStyle(.secondary).accessibilityHidden(true)
                    Text(HostStrings.text("excluded-empty")).font(.headline).multilineTextAlignment(.center)
                    emptyAddButton
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 24)
            }
        }
        .listRowBackground(Color.clear)
    }

    private var emptyAddButton: some View {
        Button(HostStrings.text("add-site")) { showAdd = true }
            .buttonStyle(.bordered)
            .accessibilityIdentifier("excluded-empty-add")
    }
}

private struct NativeExcludedEditor: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject var model: NativeSettingsModel
    @State private var expectedRevision: String?
    @State private var origin = ""
    @State private var saving = false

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
                    Text(HostStrings.text("origin-help")).font(.footnote).foregroundStyle(HostTheme.supportingText)
                        .modifier(NativeInputFooter(model: model))
                }
                NativePolicyNotice(model: model)
            }
            .disabled(saving)
            .onAppear { model.clearInputError() }
            .navigationTitle(HostStrings.text("add-excluded-site"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(HostStrings.text("cancel")) { dismiss() }.accessibilityIdentifier("editor-cancel")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(HostStrings.text("save")) { save() }
                        .disabled(saving || origin.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        .accessibilityIdentifier("excluded-save")
                }
            }
        }
        .tint(HostTheme.accent)
        // A reload moves the draft to the latest settings, so that saving again can succeed.
        .onChange(of: model.canEdit ? model.snapshot?.revision : nil) { revision in
            if let revision { expectedRevision = revision }
        }
    }

    private func save() {
        guard !saving else { return }
        saving = true
        let candidate = NativeOrigin.addingDefaultScheme(origin)
        Task {
            defer { saving = false }
            if await model.confirmed({ model.addExcluded(candidate, expectedRevision: expectedRevision) }) { dismiss() }
        }
    }
}
#endif
