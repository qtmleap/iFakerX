import Foundation
#if canImport(UIKit)
import SwiftUI
import UIKit

struct NativePasswordPolicySection: View {
    @Binding var policy: NativePasswordPolicy
    let prefix: String
    var protectLastClass = false

    private func isLastClass(_ keyPath: KeyPath<NativePasswordPolicy, Bool>) -> Bool {
        protectLastClass && policy[keyPath: keyPath] && [policy.digits, policy.lowercase, policy.uppercase, policy.symbols].filter(\.self).count == 1
    }

    var body: some View {
        Section {
            Toggle(HostStrings.text("password-digits"), isOn: $policy.digits).disabled(isLastClass(\.digits)).accessibilityIdentifier(prefix + "-digits")
            Toggle(HostStrings.text("password-lowercase"), isOn: $policy.lowercase).disabled(isLastClass(\.lowercase)).accessibilityIdentifier(prefix + "-lowercase")
            Toggle(HostStrings.text("password-uppercase"), isOn: $policy.uppercase).disabled(isLastClass(\.uppercase)).accessibilityIdentifier(prefix + "-uppercase")
            Toggle(HostStrings.text("password-symbols"), isOn: $policy.symbols).disabled(isLastClass(\.symbols)).accessibilityIdentifier(prefix + "-symbols")
            Stepper(value: $policy.length, in: NativePasswordPolicy.lengthRange) {
                Text(String(format: HostStrings.text("password-length"), policy.length)).monospacedDigit()
            }.accessibilityIdentifier(prefix + "-length")
        } header: {
            Text(HostStrings.text("password-section"))
        } footer: {
            Text(HostStrings.text(policy.hasClass ? "password-footer" : "password-none")).accessibilityIdentifier(prefix + "-password-footer")
                .foregroundStyle(HostTheme.supportingText)
        }
    }
}

struct NativeDefaultsEditor: View {
    @ObservedObject var model: NativeSettingsModel
    @State private var showAutoConsent = false

    private var behavior: NativeBehavior { model.snapshot?.policy.effectiveDefaultBehavior ?? .builtIn }

    private func setting<Value>(_ keyPath: WritableKeyPath<NativeBehavior, Value>) -> Binding<Value> {
        Binding(get: { behavior[keyPath: keyPath] }, set: { value in model.updateDefaults { $0[keyPath: keyPath] = value } })
    }

    private var passwordPolicy: Binding<NativePasswordPolicy> {
        Binding(get: { behavior.passwordPolicy ?? .builtIn }, set: { value in model.updateDefaults { $0.passwordPolicy = value } })
    }

    var body: some View {
        Form {
            Section {
                Picker(HostStrings.text("trigger"), selection: setting(\.trigger)) {
                    ForEach(NativeSettingsModel.selectableTriggers, id: \.self) { value in Text(HostStrings.text("trigger-" + value)).tag(value) }
                }.accessibilityIdentifier("defaults-trigger")
                Picker(HostStrings.text("mode"), selection: Binding(get: { behavior.mode }, set: { mode in
                    if mode == "auto" { showAutoConsent = true }
                    else { model.updateDefaults { $0.mode = "confirm"; $0.autoApproved = false } }
                })) {
                    Text(HostStrings.text("mode-confirm")).tag("confirm")
                    Text(HostStrings.text("mode-auto")).tag("auto")
                }.accessibilityIdentifier("defaults-mode")
                Picker(HostStrings.text("name-style"), selection: setting(\.nameStyle)) {
                    ForEach(["any", "male", "female", "neutral"], id: \.self) { value in Text(HostStrings.text("name-" + value)).tag(value) }
                }.accessibilityIdentifier("defaults-name")
                Toggle(HostStrings.text("fill-password"), isOn: setting(\.fillPassword)).accessibilityIdentifier("defaults-password")
                Toggle(HostStrings.text("fill-phone"), isOn: setting(\.fillTel)).accessibilityIdentifier("defaults-phone")
            } footer: {
                VStack(alignment: .leading, spacing: 6) {
                    Text(HostStrings.text("phone-warning")).accessibilityIdentifier("defaults-phone-note")
                    Text(HostStrings.text("defaults-scope")).accessibilityIdentifier("defaults-footer")
                }
                .foregroundStyle(HostTheme.supportingText)
            }.disabled(!model.canEdit)
            if behavior.fillPassword {
                NativePasswordPolicySection(policy: passwordPolicy, prefix: "defaults", protectLastClass: true).disabled(!model.canEdit)
            }
            NativePolicyNotice(model: model)
        }
        .animation(.default, value: behavior.fillPassword)
        .navigationTitle(HostStrings.text("default-behavior"))
        .navigationBarTitleDisplayMode(.inline)
        .alert(HostStrings.text("defaults-auto-title"), isPresented: $showAutoConsent) {
            Button(HostStrings.text("cancel"), role: .cancel) {}
            Button(HostStrings.text("allow")) { model.updateDefaults { $0.mode = "auto"; $0.autoApproved = true } }
        } message: { Text(HostStrings.text("defaults-auto-warning")) }
    }
}
#endif
