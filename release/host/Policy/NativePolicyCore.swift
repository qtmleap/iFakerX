import Foundation

struct NativePolicyError: Error, Equatable {
    let code: String
    init(_ code: String) { self.code = code }
}

enum NativeSourceProfile {
    static func identifier(in userInfo: [AnyHashable: Any]?, key: String) -> String? {
        guard let userInfo else { return nil }
        guard let value = userInfo[key] else { return "default" }
        if let profile = value as? UUID { return profile.uuidString }
        if let profile = value as? NSUUID { return profile.uuidString }
        return nil
    }
}

let nativeMaxDocumentBytes = 131072

struct NativePolicyKey: CodingKey {
    let stringValue: String
    var intValue: Int? { nil }
    init(_ value: String) { stringValue = value }
    init?(stringValue: String) { self.stringValue = stringValue }
    init?(intValue: Int) { nil }
}

func nativeStrictContainer(_ decoder: Decoder, required: Set<String>, optional: Set<String> = []) throws -> KeyedDecodingContainer<NativePolicyKey> {
    let container = try decoder.container(keyedBy: NativePolicyKey.self)
    let keys = Set(container.allKeys.map { $0.stringValue })
    guard required.isSubset(of: keys), keys.isSubset(of: required.union(optional)) else {
        throw DecodingError.dataCorrupted(DecodingError.Context(codingPath: decoder.codingPath, debugDescription: "keys"))
    }
    return container
}

func nativeWholeNumber(_ container: KeyedDecodingContainer<NativePolicyKey>, _ key: String) throws -> Int {
    let number = try container.decode(Double.self, forKey: NativePolicyKey(key))
    guard number == number.rounded(), abs(number) < 1_000_000 else {
        throw DecodingError.dataCorrupted(DecodingError.Context(codingPath: container.codingPath, debugDescription: "integer"))
    }
    return Int(number)
}

func nativeIsUUID(_ text: String) -> Bool {
    text.utf8.count == 36 && UUID(uuidString: text) != nil
}

func nativeIsHash(_ text: String) -> Bool {
    text.utf8.count == 64 && text.utf8.allSatisfy { ($0 >= 48 && $0 <= 57) || ($0 >= 97 && $0 <= 102) }
}

func nativeIsProfile(_ text: String) -> Bool {
    text == "default" || nativeIsUUID(text)
}

func nativeEncode<T: Encodable>(_ value: T) throws -> Data {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
    do { return try encoder.encode(value) } catch { throw NativePolicyError("native-invalid-settings") }
}
