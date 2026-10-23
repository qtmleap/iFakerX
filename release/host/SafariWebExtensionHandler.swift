import Foundation
import SafariServices

class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {
    func beginRequest(with context: NSExtensionContext) {
        let item = context.inputItems.first as? NSExtensionItem
        let message = item?.userInfo?[SFExtensionMessageKey] as? [String: Any] ?? [:]
        let reply = NativePolicyBridge(store: NativePolicyStore.appGroup())
            .response(to: message, sourceProfile: sourceProfile(of: item))
        let response = NSExtensionItem()
        response.userInfo = [SFExtensionMessageKey: reply]
        context.completeRequest(returningItems: [response], completionHandler: nil)
    }

    private func sourceProfile(of item: NSExtensionItem?) -> String? {
        guard let userInfo = item?.userInfo else { return nil }
        if #available(iOS 17.0, macOS 14.0, *) {
            return NativeSourceProfile.identifier(in: userInfo, key: SFExtensionProfileKey)
        }
        return "default"
    }
}
