import Foundation

struct NativePolicyBridge {
    let store: NativePolicyStore

    func response(to request: [String: Any], sourceProfile: String?) -> [String: Any] {
        guard let identifiers = Self.identifiers(request) else { return ["error": "native-invalid-request"] }
        let keys = Set(request.keys)
        guard let operation = request["operation"] as? String else { return Self.failure(identifiers, "native-invalid-request") }
        do {
            switch operation {
                case "get-settings":
                    guard keys == ["protocol", "requestId", "operation"] else { throw NativePolicyError("native-invalid-request") }
                    let settings = try store.readRuntimeSettings()
                    let object = try JSONSerialization.jsonObject(with: nativeEncode(settings.snapshot))
                    var reply = identifiers.merging(["snapshot": object]) { $1 }
                    if settings.canStageLegacy { reply["canStageLegacy"] = true }
                    return reply
                case "stage-import":
                    guard keys == ["protocol", "requestId", "operation", "policy"], let raw = request["policy"],
                          JSONSerialization.isValidJSONObject(raw),
                          let data = try? JSONSerialization.data(withJSONObject: raw),
                          let policy = try? JSONDecoder().decode(NativePolicy.self, from: data)
                    else {
                        throw NativePolicyError("native-invalid-request")
                    }
                    guard let profile = sourceProfile else { throw NativePolicyError("native-profile-unavailable") }
                    let candidate = try store.stageImport(policy, sourceProfile: profile)
                    return identifiers.merging(["candidateId": candidate.candidateId, "candidateHash": candidate.hash]) { $1 }
                default:
                    throw NativePolicyError("native-unsupported")
            }
        } catch let error as NativePolicyError {
            return Self.failure(identifiers, error.code)
        } catch {
            return Self.failure(identifiers, "native-unavailable")
        }
    }

    private static func failure(_ identifiers: [String: Any], _ code: String) -> [String: Any] {
        identifiers.merging(["error": code]) { $1 }
    }

    private static func identifiers(_ request: [String: Any]) -> [String: Any]? {
        guard let number = request["protocol"] as? NSNumber, !isBoolean(number), number.doubleValue == 1,
              let requestId = request["requestId"] as? String, nativeIsUUID(requestId) else { return nil }
        return ["protocol": 1, "requestId": requestId]
    }

    private static func isBoolean(_ number: NSNumber) -> Bool {
        #if canImport(Darwin)
        CFGetTypeID(number) == CFBooleanGetTypeID()
        #else
        number.objCType.pointee == 0x63
        #endif
    }
}
