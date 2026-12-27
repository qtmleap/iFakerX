import UIKit

final class KeyboardViewController: UIInputViewController {
    private func localized(_ key: String) -> String { KeyboardEnvironment.localized(key) }

    private let nameButton = UIButton(type: .system)
    private let addressButton = UIButton(type: .system)
    private let emailButton = UIButton(type: .system)
    private let familyButton = UIButton(type: .system)
    private let givenButton = UIButton(type: .system)
    private let postalButton = UIButton(type: .system)
    private let prefectureButton = UIButton(type: .system)
    private let cityButton = UIButton(type: .system)
    private let townButton = UIButton(type: .system)
    private let nextButton = UIButton(type: .system)
    private let status = UILabel()
    private var dataset: ProfileDataset?
    private var profile: GeneratedProfile?
    private var alias = KeyboardAliasPresenter { KeyboardEnvironment.aliasStore }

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
            stack.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor, constant: -24),
        ])
        let height = view.heightAnchor.constraint(equalToConstant: 320)
        height.priority = .defaultHigh
        height.isActive = true
        status.font = .preferredFont(forTextStyle: .caption1)
        status.numberOfLines = 2
        status.accessibilityIdentifier = "ifakerxKeyboardStatus"
        stack.addArrangedSubview(status)
        let fullButtons: [(UIButton, Selector, String)] = [
            (nameButton, #selector(insertName), "ifakerxKeyboardInsertName"),
            (addressButton, #selector(insertAddress), "ifakerxKeyboardInsertAddress"),
            (emailButton, #selector(insertEmail), "ifakerxKeyboardInsertEmail"),
        ]
        for (button, selector, identifier) in fullButtons {
            prepare(button, action: selector, identifier: identifier, minimumHeight: 50)
            stack.addArrangedSubview(button)
        }
        let splitRows: [[(UIButton, Selector, String)]] = [
            [(familyButton, #selector(insertFamily), "ifakerxKeyboardInsertFamily"),
             (givenButton, #selector(insertGiven), "ifakerxKeyboardInsertGiven")],
            [(postalButton, #selector(insertPostal), "ifakerxKeyboardInsertPostal"),
             (prefectureButton, #selector(insertPrefecture), "ifakerxKeyboardInsertPrefecture")],
            [(cityButton, #selector(insertCity), "ifakerxKeyboardInsertCity"),
             (townButton, #selector(insertTown), "ifakerxKeyboardInsertTown")],
        ]
        for fields in splitRows {
            let row = UIStackView()
            row.axis = .horizontal
            row.distribution = .fillEqually
            row.spacing = 8
            for (button, selector, identifier) in fields {
                prepare(button, action: selector, identifier: identifier, minimumHeight: 46)
                row.addArrangedSubview(button)
            }
            stack.addArrangedSubview(row)
        }
        let controls = UIStackView()
        controls.translatesAutoresizingMaskIntoConstraints = false
        controls.axis = .horizontal
        controls.distribution = .fillEqually
        controls.spacing = 8
        nextButton.setTitle(localized("keyboard.next"), for: .normal)
        nextButton.accessibilityIdentifier = "ifakerxNextKeyboard"
        nextButton.addTarget(self, action: #selector(showKeyboardList(_:event:)), for: .allTouchEvents)
        controls.addArrangedSubview(nextButton)
        let reload = UIButton(type: .system)
        reload.setTitle(localized("keyboard.reload"), for: .normal)
        reload.accessibilityIdentifier = "ifakerxKeyboardReload"
        reload.addTarget(self, action: #selector(reloadValues), for: .touchUpInside)
        controls.addArrangedSubview(reload)
        let delete = UIButton(type: .system)
        delete.setTitle(localized("keyboard.delete"), for: .normal)
        delete.accessibilityIdentifier = "ifakerxKeyboardDelete"
        delete.addTarget(self, action: #selector(deleteBackward), for: .touchUpInside)
        controls.addArrangedSubview(delete)
        let lineBreak = UIButton(type: .system)
        lineBreak.setTitle(localized("keyboard.return"), for: .normal)
        lineBreak.accessibilityIdentifier = "ifakerxKeyboardReturn"
        lineBreak.addTarget(self, action: #selector(insertReturn), for: .touchUpInside)
        controls.addArrangedSubview(lineBreak)
        for button in [nextButton, reload, delete, lineBreak] {
            button.titleLabel?.adjustsFontSizeToFitWidth = true
            button.titleLabel?.minimumScaleFactor = 0.6
        }
        controls.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
        view.addSubview(controls)
        NSLayoutConstraint.activate([
            controls.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 12),
            controls.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -12),
            controls.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -8),
            scroll.bottomAnchor.constraint(equalTo: controls.topAnchor, constant: -8),
        ])
        reloadValues()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        refreshAlias()
    }

    override func textDidChange(_ textInput: UITextInput?) {
        if alias.invalidateIfStale() { showInvalidatedAlias() }
    }

    private func prepare(_ button: UIButton, action: Selector, identifier: String, minimumHeight: CGFloat) {
        button.accessibilityIdentifier = identifier
        button.addTarget(self, action: action, for: .touchUpInside)
        button.heightAnchor.constraint(greaterThanOrEqualToConstant: minimumHeight).isActive = true
    }

    private func configure(_ button: UIButton, title: String, value: String?) {
        var configuration = UIButton.Configuration.tinted()
        configuration.title = title
        let detail = value ?? localized("keyboard.unavailable")
        configuration.subtitle = detail
        configuration.titleAlignment = .leading
        configuration.contentInsets = NSDirectionalEdgeInsets(top: 6, leading: 12, bottom: 6, trailing: 12)
        button.configuration = configuration
        button.contentHorizontalAlignment = .leading
        // The title alone is the label; otherwise the subtitle would be read twice.
        button.accessibilityLabel = title
        button.accessibilityValue = detail
        button.isEnabled = value != nil
    }

    private func refreshAlias() {
        alias.refresh()
        configure(emailButton, title: localized("keyboard.email"), value: alias.displayed?.address)
        showStatus(profile == nil ? "keyboard.status.noData" : alias.displayed == nil ? "keyboard.status.noEmail" : "keyboard.status.ready")
        nextButton.isHidden = !needsInputModeSwitchKey
    }

    private func showInvalidatedAlias() {
        configure(emailButton, title: localized("keyboard.email"), value: nil)
        showStatus("keyboard.status.changed")
    }

    private func showStatus(_ key: String) {
        status.text = localized(key)
        status.accessibilityValue = localized(hasFullAccess ? "keyboard.fullAccess.on" : "keyboard.fullAccess.off")
    }

    @objc private func reloadValues() {
        profile = try? dataset?.generate()
        configure(nameButton, title: localized("keyboard.name"), value: profile?.fullJapaneseName)
        configure(addressButton, title: localized("keyboard.address"), value: profile?.completeAddress)
        configure(familyButton, title: localized("keyboard.family"), value: profile?.familyName)
        configure(givenButton, title: localized("keyboard.given"), value: profile?.givenName)
        configure(postalButton, title: localized("keyboard.postal"), value: profile?.postalCode)
        configure(prefectureButton, title: localized("keyboard.prefecture"), value: profile?.prefecture)
        configure(cityButton, title: localized("keyboard.city"), value: profile?.city)
        configure(townButton, title: localized("keyboard.town"), value: profile?.town)
        refreshAlias()
    }

    private func insert(_ value: String?) {
        guard let value else { return }
        textDocumentProxy.insertText(value)
    }

    @objc private func insertName() { insert(profile?.fullJapaneseName) }
    @objc private func insertAddress() { insert(profile?.completeAddress) }
    @objc private func insertFamily() { insert(profile?.familyName) }
    @objc private func insertGiven() { insert(profile?.givenName) }
    @objc private func insertPostal() { insert(profile?.postalCode) }
    @objc private func insertPrefecture() { insert(profile?.prefecture) }
    @objc private func insertCity() { insert(profile?.city) }
    @objc private func insertTown() { insert(profile?.town) }
    @objc private func deleteBackward() { textDocumentProxy.deleteBackward() }
    @objc private func insertReturn() { textDocumentProxy.insertText("\n") }

    @objc private func insertEmail() {
        guard let value = alias.addressToInsert() else {
            showInvalidatedAlias()
            return
        }
        textDocumentProxy.insertText(value)
    }

    @objc private func showKeyboardList(_ sender: UIButton, event: UIEvent) {
        handleInputModeList(from: sender, with: event)
    }
}
