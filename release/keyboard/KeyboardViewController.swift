import UIKit

final class KeyboardViewController: UIInputViewController {
    private func localized(_ key: String) -> String { KeyboardEnvironment.localized(key) }

    private let nameButton = UIButton(type: .system)
    private let addressButton = UIButton(type: .system)
    private let emailButton = UIButton(type: .system)
    private let nextButton = UIButton(type: .system)
    private let status = UILabel()
    private var dataset: ProfileDataset?
    private var profile: GeneratedProfile?
    private var displayedAlias: AliasSelection?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .secondarySystemBackground
        dataset = try? ProfileDataset(directory: KeyboardEnvironment.resources)
        let stack = UIStackView()
        let scroll = UIScrollView()
        scroll.translatesAutoresizingMaskIntoConstraints = false
        stack.axis = .vertical
        stack.spacing = 8
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(scroll)
        scroll.addSubview(stack)
        NSLayoutConstraint.activate([
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            scroll.topAnchor.constraint(equalTo: view.topAnchor, constant: 8),
            stack.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor, constant: 12),
            stack.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor, constant: -12),
            stack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
            stack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
            stack.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor, constant: -24)
        ])
        let height = view.heightAnchor.constraint(equalToConstant: 320)
        height.priority = .defaultHigh
        height.isActive = true
        status.font = .preferredFont(forTextStyle: .caption1)
        status.numberOfLines = 2
        status.accessibilityIdentifier = "ifakerxKeyboardStatus"
        stack.addArrangedSubview(status)
        for (button, selector, identifier) in [
            (nameButton, #selector(insertName), "ifakerxKeyboardInsertName"),
            (addressButton, #selector(insertAddress), "ifakerxKeyboardInsertAddress"),
            (emailButton, #selector(insertEmail), "ifakerxKeyboardInsertEmail")
        ] {
            button.accessibilityIdentifier = identifier
            button.addTarget(self, action: selector, for: .touchUpInside)
            button.heightAnchor.constraint(greaterThanOrEqualToConstant: 50).isActive = true
            stack.addArrangedSubview(button)
        }
        let controls = UIStackView()
        controls.translatesAutoresizingMaskIntoConstraints = false
        controls.axis = .horizontal
        controls.distribution = .fillEqually
        controls.spacing = 12
        nextButton.setTitle(localized("keyboard.next"), for: .normal)
        nextButton.accessibilityIdentifier = "ifakerxNextKeyboard"
        nextButton.addTarget(self, action: #selector(showKeyboardList(_:event:)), for: .allTouchEvents)
        controls.addArrangedSubview(nextButton)
        let reload = UIButton(type: .system)
        reload.setTitle(localized("keyboard.reload"), for: .normal)
        reload.accessibilityIdentifier = "ifakerxKeyboardReload"
        reload.addTarget(self, action: #selector(reloadValues), for: .touchUpInside)
        controls.addArrangedSubview(reload)
        controls.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
        view.addSubview(controls)
        NSLayoutConstraint.activate([
            controls.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 12),
            controls.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -12),
            controls.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -8),
            scroll.bottomAnchor.constraint(equalTo: controls.topAnchor, constant: -8)
        ])
        reloadValues()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        refreshAlias()
    }

    override func textDidChange(_ textInput: UITextInput?) {
        if let displayedAlias, KeyboardEnvironment.aliasStore.confirmedAddress(for: displayedAlias) == nil {
            invalidateAlias()
        }
    }

    private func configure(_ button: UIButton, title: String, value: String?) {
        var configuration = UIButton.Configuration.tinted()
        configuration.title = title
        configuration.subtitle = value ?? localized("keyboard.unavailable")
        configuration.titleAlignment = .leading
        configuration.contentInsets = NSDirectionalEdgeInsets(top: 6, leading: 12, bottom: 6, trailing: 12)
        button.configuration = configuration
        button.contentHorizontalAlignment = .leading
        button.accessibilityValue = value
        button.isEnabled = value != nil
    }

    private func refreshAlias() {
        displayedAlias = KeyboardEnvironment.aliasStore.readSelection()
        configure(emailButton, title: localized("keyboard.email"), value: displayedAlias?.address)
        status.text = localized(profile == nil ? "keyboard.status.noData" : displayedAlias == nil ? "keyboard.status.noEmail" : "keyboard.status.ready")
        status.accessibilityValue = "fullAccess=" + String(hasFullAccess) + ";alias=" + String(displayedAlias != nil)
        nextButton.isHidden = !needsInputModeSwitchKey
    }

    private func invalidateAlias() {
        displayedAlias = nil
        configure(emailButton, title: localized("keyboard.email"), value: nil)
        status.text = localized("keyboard.status.changed")
        status.accessibilityValue = "fullAccess=" + String(hasFullAccess) + ";alias=false"
    }

    @objc private func reloadValues() {
        profile = try? dataset?.generate()
        configure(nameButton, title: localized("keyboard.name"), value: profile?.fullJapaneseName)
        configure(addressButton, title: localized("keyboard.address"), value: profile?.completeAddress)
        refreshAlias()
    }

    @objc private func insertName() {
        guard let value = profile?.fullJapaneseName else { return }
        textDocumentProxy.insertText(value)
    }

    @objc private func insertAddress() {
        guard let value = profile?.completeAddress else { return }
        textDocumentProxy.insertText(value)
    }

    @objc private func insertEmail() {
        guard let displayedAlias,
              let value = KeyboardEnvironment.aliasStore.confirmedAddress(for: displayedAlias) else {
            invalidateAlias()
            return
        }
        textDocumentProxy.insertText(value)
    }

    @objc private func showKeyboardList(_ sender: UIButton, event: UIEvent) {
        handleInputModeList(from: sender, with: event)
    }
}
