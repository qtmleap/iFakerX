import UIKit

final class ReceiverViewController: UIViewController, UITextViewDelegate {
    private let timeline = AutoFillTimeline(role: .receiver)
    private let nameField = UITextField()
    private let emailField = UITextField()
    private let addressField = UITextView()
    private var lastFlags: [AutoFillTimeline.Flag: Bool]?
    private var sampler: DispatchSourceTimer?

    deinit {
        sampler?.cancel()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "iFakerX Receiver"
        view.backgroundColor = .systemBackground
        let done = UIBarButtonItem(barButtonSystemItem: .done, target: self, action: #selector(dismissKeyboard))
        done.accessibilityIdentifier = "dismissReceivingKeyboard"
        navigationItem.rightBarButtonItem = done
        buildLayout()
        timeline.mark(.receiverLoaded)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        let flags = snapshot()
        lastFlags = flags
        timeline.mark(.receiverAppeared, flags: flags)
        startSampling()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        sampler?.cancel()
        sampler = nil
    }

    func textViewDidBeginEditing(_ textView: UITextView) {
        observe(.receiverState)
    }

    func textViewDidEndEditing(_ textView: UITextView) {
        observe(.receiverState)
    }

    func textViewDidChange(_ textView: UITextView) {
        observe(.receiverInput)
    }

    private func startSampling() {
        guard sampler == nil else { return }
        let source = DispatchSource.makeTimerSource(queue: .main)
        source.schedule(deadline: .now() + 0.5, repeating: 0.5)
        source.setEventHandler { [weak self] in self?.observe(.receiverState) }
        sampler = source
        source.resume()
    }

    private func snapshot() -> [AutoFillTimeline.Flag: Bool] {
        let window = view.window
        let scene = window?.windowScene?.activationState
        let name = nameField.text ?? ""
        return [
            .windowAttached: window != nil,
            .sceneForeground: scene == .foregroundActive || scene == .foregroundInactive,
            .sceneActive: scene == .foregroundActive,
            .presented: presentedViewController != nil || navigationController?.presentedViewController != nil,
            .nameFirstResponder: nameField.isFirstResponder,
            .addressFirstResponder: addressField.isFirstResponder,
            .emailFirstResponder: emailField.isFirstResponder,
            .nameFilled: !name.isEmpty,
            .addressFilled: !addressField.text.isEmpty,
            .emailFilled: !(emailField.text ?? "").isEmpty,
            .nameIsLiteral: name == "ABC123"
        ]
    }

    private func observe(_ phase: AutoFillTimeline.Phase) {
        let flags = snapshot()
        guard flags != lastFlags else { return }
        lastFlags = flags
        timeline.mark(phase, flags: flags)
    }

    private func buildLayout() {
        let scroll = UIScrollView()
        scroll.accessibilityIdentifier = "receivingScroll"
        scroll.keyboardDismissMode = .interactive
        scroll.translatesAutoresizingMaskIntoConstraints = false
        let stack = UIStackView()
        stack.axis = .vertical
        stack.spacing = 14
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(scroll)
        scroll.addSubview(stack)
        NSLayoutConstraint.activate([
            scroll.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            scroll.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            scroll.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
            stack.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor, constant: 20),
            stack.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor, constant: -20),
            stack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 20),
            stack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -20),
            stack.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor, constant: -40)
        ])

        configure(nameField, placeholder: "Name", identifier: "receivedName")
        configure(emailField, placeholder: "Email", identifier: "receivedEmail")
        emailField.textContentType = .emailAddress
        emailField.keyboardType = .emailAddress
        emailField.autocapitalizationType = .none
        emailField.autocorrectionType = .no
        addressField.textContentType = .fullStreetAddress
        addressField.accessibilityIdentifier = "receivedAddress"
        addressField.accessibilityLabel = "Address"
        addressField.font = .preferredFont(forTextStyle: .body)
        addressField.layer.borderColor = UIColor.separator.cgColor
        addressField.layer.borderWidth = 1
        addressField.layer.cornerRadius = 8
        addressField.isScrollEnabled = false
        addressField.delegate = self
        addressField.heightAnchor.constraint(greaterThanOrEqualToConstant: 96).isActive = true

        let clear = UIButton(type: .system)
        clear.setTitle("Clear fields", for: .normal)
        clear.accessibilityIdentifier = "clearReceivedFields"
        clear.addTarget(self, action: #selector(clearFields), for: .touchUpInside)
        clear.heightAnchor.constraint(greaterThanOrEqualToConstant: 48).isActive = true

        stack.addArrangedSubview(label("Name"))
        stack.addArrangedSubview(nameField)
        stack.addArrangedSubview(label("Address"))
        stack.addArrangedSubview(addressField)
        stack.addArrangedSubview(label("Email"))
        stack.addArrangedSubview(emailField)
        stack.addArrangedSubview(clear)
    }

    private func configure(_ field: UITextField, placeholder: String, identifier: String) {
        field.placeholder = placeholder
        field.accessibilityLabel = placeholder
        field.accessibilityIdentifier = identifier
        field.borderStyle = .roundedRect
        field.font = .preferredFont(forTextStyle: .body)
        field.addTarget(self, action: #selector(fieldChanged), for: .editingChanged)
        field.addTarget(self, action: #selector(fieldStateChanged), for: .editingDidBegin)
        field.addTarget(self, action: #selector(fieldStateChanged), for: .editingDidEnd)
        field.heightAnchor.constraint(greaterThanOrEqualToConstant: 48).isActive = true
    }

    private func label(_ text: String) -> UILabel {
        let label = UILabel()
        label.text = text
        label.font = .preferredFont(forTextStyle: .headline)
        return label
    }

    @objc private func fieldChanged() {
        observe(.receiverInput)
    }

    @objc private func fieldStateChanged() {
        observe(.receiverState)
    }

    @objc private func dismissKeyboard() {
        view.endEditing(true)
        observe(.receiverState)
    }

    @objc private func clearFields() {
        nameField.text = ""
        emailField.text = ""
        addressField.text = ""
        let flags = snapshot()
        lastFlags = flags
        timeline.mark(.receiverClear, flags: flags)
    }
}
