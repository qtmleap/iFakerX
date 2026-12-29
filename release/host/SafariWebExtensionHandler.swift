import Foundation
import SafariServices

class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {
    func beginRequest(with context: NSExtensionContext) {
        let item = context.inputItems.first as? NSExtensionItem
        let message = item?.userInfo?[SFExtensionMessageKey] as? [String: Any] ?? [:]
        #if IFAKERX_HME_PUBLIC || (DEBUG && IFAKERX_HME_EXPERIMENT)
        let reply: [String: Any] = if message["channel"] as? String == "ifakerx-hme" {
            NativeHmeBridge(store: .appGroup()).response(to: message, sourceProfile: sourceProfile(of: item))
        } else {
            NativePolicyBridge(store: .appGroup()).response(to: message, sourceProfile: sourceProfile(of: item))
        }
        #else
        let reply = NativePolicyBridge(store: NativePolicyStore.appGroup())
            .response(to: message, sourceProfile: sourceProfile(of: item))
        #endif
        let response = NSExtensionItem()
        response.userInfo = [SFExtensionMessageKey: reply]
        context.completeRequest(returningItems: [response], completionHandler: nil)
    }

    private func sourceProfile(of item: NSExtensionItem?) -> String? {
        guard let userInfo = item?.userInfo else { return nil }
        #if os(iOS)
        return NativeSourceProfile.identifier(in: userInfo, key: SFExtensionProfileKey)
        #else
        if #available(macOS 14.0, *) {
            return NativeSourceProfile.identifier(in: userInfo, key: SFExtensionProfileKey)
        }
        return "default"
        #endif
    }
}
