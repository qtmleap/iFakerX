import UIKit
import AuthenticationServices

final class CredentialProviderViewController: ASCredentialProviderViewController {
    private enum Mode: String {
        case none
        case text
        case password
    }

    private var mode = Mode.none
    private var finished = false
    private let timeline = AutoFillTimeline(role: .provider)

    private let modeLabel = UILabel()
    private let insertTextButton = UIButton(type: .system)
    private let insertCredentialButton = UIButton(type: .system)
    private let cancelButton = UIButton(type: .system)

    override func viewDidLoad() {
        super.viewDidLoad()
        timeline.mark(.providerViewLoaded)
        view.backgroundColor = .systemBackground

        modeLabel.accessibilityIdentifier = "minimalProviderMode"
        modeLabel.textAlignment = .center

        configure(insertTextButton, title: "Insert text", identifier: "minimalInsertText", action: #selector(insertText))
        configure(insertCredentialButton, title: "Insert credential", identifier: "minimalInsertCredential", action: #selector(insertCredential))
        configure(cancelButton, title: "Cancel", identifier: "minimalCancel", action: #selector(cancel))

        let stack = UIStackView(arrangedSubviews: [modeLabel, insertTextButton, insertCredentialButton, cancelButton])
        stack.axis = .vertical
        stack.spacing = 16
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerYAnchor.constraint(equalTo: view.safeAreaLayoutGuide.centerYAnchor),
            stack.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -24)
        ])
        render()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        timeline.mark(.providerViewAppeared)
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        timeline.mark(.providerViewDisappeared)
    }

    override func prepareInterfaceForUserChoosingTextToInsert() {
        finished = false
        timeline.mark(.prepareTextEnter)
        mode = .text
        render()
        timeline.mark(.prepareTextExit)
    }

    override func prepareCredentialList(for serviceIdentifiers: [ASCredentialServiceIdentifier]) {
        finished = false
        timeline.mark(.prepareListEnter)
        mode = .password
        render()
        timeline.mark(.prepareListExit)
    }

    override func prepareInterfaceToProvideCredential(for credentialRequest: any ASCredentialRequest) {
        finished = false
        timeline.mark(.preparePasswordEnter)
        mode = credentialRequest is ASPasswordCredentialRequest ? .password : .none
        render()
        timeline.mark(.preparePasswordExit)
    }

    override func provideCredentialWithoutUserInteraction(for credentialRequest: any ASCredentialRequest) {
        timeline.mark(.otherPassword)
        extensionContext.cancelRequest(withError: ASExtensionError(.userInteractionRequired))
    }

    private func configure(_ button: UIButton, title: String, identifier: String, action: Selector) {
        button.setTitle(title, for: .normal)
        button.accessibilityIdentifier = identifier
        button.addTarget(self, action: action, for: .touchUpInside)
    }

    private func render() {
        guard isViewLoaded else { return }
        modeLabel.text = mode.rawValue
        insertTextButton.isEnabled = mode == .text
        insertCredentialButton.isEnabled = mode == .password
    }

    @objc private func insertText() {
        guard mode == .text else { return }
        guard !finished else { return }
        finished = true
        timeline.mark(.completeTextEnter)
        extensionContext.completeRequest(withTextToInsert: "ABC123", completionHandler: { [timeline] expired in timeline.mark(.completeTextCallback, flags: [.expired: expired]) })
        timeline.mark(.completeTextReturn)
    }

    @objc private func insertCredential() {
        guard mode == .password else { return }
        guard !finished else { return }
        finished = true
        let credential = ASPasswordCredential(user: "autofill-probe@example.invalid", password: "Probe-Only-42!")
        timeline.mark(.completeCredentialEnter)
        extensionContext.completeRequest(withSelectedCredential: credential, completionHandler: nil)
        timeline.mark(.completeCredentialReturn)
    }

    @objc private func cancel() {
        guard !finished else { return }
        finished = true
        timeline.mark(.cancel)
        extensionContext.cancelRequest(withError: ASExtensionError(.userCanceled))
    }
}
