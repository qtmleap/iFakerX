import Foundation

fileprivate func nativeIsJSSpace(_ scalar: Unicode.Scalar) -> Bool {
    switch scalar.value {
    case 0x09...0x0D, 0x20, 0xA0, 0x1680, 0x2000...0x200A, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF: return true
    default: return false
    }
}

enum NativeOrigin {
    private static let localSuffixes: Set<String> = ["localhost", "local", "internal", "home", "lan"]
    private static let ignorable: Set<UInt32> = Set<UInt32>([0xAD, 0x34F, 0x180B, 0x180C, 0x180D, 0x200B, 0x2060, 0xFEFF]).union(0xFE00...0xFE0F)

    static func normalize(_ input: String) throws -> String {
        let failure = NativePolicyError("native-invalid-settings")
        var scalars = Array(input.unicodeScalars)
        while let first = scalars.first, nativeIsJSSpace(first) { scalars.removeFirst() }
        while let last = scalars.last, nativeIsJSSpace(last) { scalars.removeLast() }
        if scalars.contains(where: { nativeIsJSSpace($0) || $0 == "\\" || $0 == "*" }) { throw failure }
        while let last = scalars.last, last.value < 0x20 { scalars.removeLast() }
        let prefix = Array("https://".unicodeScalars)
        guard scalars.count > prefix.count else { throw failure }
        for index in prefix.indices {
            let scalar = scalars[index]
            let lowered = scalar.value >= 65 && scalar.value <= 90 ? scalar.value + 32 : scalar.value
            guard lowered == prefix[index].value else { throw failure }
        }
        let rest = scalars[prefix.count...]
        let authority = rest.prefix { $0 != "/" && $0 != "?" && $0 != "#" }
        guard !authority.isEmpty, !authority.contains("@") else { throw failure }
        let hostScalars: [Unicode.Scalar]
        var portText: [Unicode.Scalar] = []
        if let colon = authority.firstIndex(of: ":") {
            hostScalars = Array(authority[authority.startIndex..<colon])
            portText = Array(authority[authority.index(after: colon)...])
        } else {
            hostScalars = Array(authority)
        }
        var port = 443
        if !portText.isEmpty {
            guard portText.allSatisfy({ $0.value >= 48 && $0.value <= 57 }) else { throw failure }
            let digits = portText.drop { $0 == "0" }
            guard digits.count <= 5 else { throw failure }
            port = digits.isEmpty ? 0 : Int(String(String.UnicodeScalarView(digits))) ?? 70000
            guard port <= 65535 else { throw failure }
        }
        let host = try asciiHost(String(String.UnicodeScalarView(hostScalars)))
        return "https://" + host + (port == 443 ? "" : ":" + String(port))
    }

    private static func percentDecoded(_ text: String) throws -> String {
        let bytes = Array(text.utf8)
        var output: [UInt8] = []
        var index = 0
        func hex(_ byte: UInt8) -> UInt8? {
            switch byte {
            case 48...57: return byte - 48
            case 65...70: return byte - 55
            case 97...102: return byte - 87
            default: return nil
            }
        }
        while index < bytes.count {
            if bytes[index] == 37, index + 2 < bytes.count, let high = hex(bytes[index + 1]), let low = hex(bytes[index + 2]) {
                output.append(high * 16 + low)
                index += 3
            } else {
                output.append(bytes[index])
                index += 1
            }
        }
        guard let decoded = String(bytes: output, encoding: .utf8) else { throw NativePolicyError("native-invalid-settings") }
        return decoded
    }

    private static func asciiHost(_ raw: String) throws -> String {
        let failure = NativePolicyError("native-invalid-settings")
        let decoded = try percentDecoded(raw)
        let kept = String(String.UnicodeScalarView(decoded.unicodeScalars.filter { !ignorable.contains($0.value) }))
        let mapped = kept.precomposedStringWithCompatibilityMapping.lowercased()
            .replacingOccurrences(of: "\u{3002}", with: ".")
        var labels: [String] = []
        for label in mapped.split(separator: ".", omittingEmptySubsequences: false) {
            let scalars = Array(label.unicodeScalars)
            guard !scalars.isEmpty else { throw failure }
            if scalars.allSatisfy({ $0.value < 128 }) {
                labels.append(String(label))
            } else {
                guard let encoded = punycode(scalars.map { $0.value }) else { throw failure }
                labels.append("xn--" + encoded)
            }
        }
        guard labels.count >= 2 else { throw failure }
        for label in labels {
            let bytes = Array(label.utf8)
            guard !bytes.isEmpty,
                  bytes.allSatisfy({ ($0 >= 97 && $0 <= 122) || ($0 >= 48 && $0 <= 57) || $0 == 45 }),
                  bytes.first != 45, bytes.last != 45 else { throw failure }
        }
        let last = labels[labels.count - 1]
        if last.utf8.allSatisfy({ $0 >= 48 && $0 <= 57 }) { throw failure }
        if last.hasPrefix("0x"), last.dropFirst(2).utf8.allSatisfy({ ($0 >= 48 && $0 <= 57) || ($0 >= 97 && $0 <= 102) }) { throw failure }
        if localSuffixes.contains(last) { throw failure }
        return labels.joined(separator: ".")
    }

    private static func punycode(_ label: [UInt32]) -> String? {
        let base: UInt64 = 36, tMin: UInt64 = 1, tMax: UInt64 = 26, skew: UInt64 = 38, damp: UInt64 = 700
        var n: UInt64 = 128, delta: UInt64 = 0, bias: UInt64 = 72
        let points = label.map { UInt64($0) }
        var output: [UInt8] = points.filter { $0 < 128 }.map { UInt8($0) }
        let basicCount = UInt64(output.count)
        var handled = basicCount
        if basicCount > 0 { output.append(45) }
        func digit(_ value: UInt64) -> UInt8 { value < 26 ? UInt8(97 + value) : UInt8(22 + value) }
        func adapt(_ delta: UInt64, _ count: UInt64, _ first: Bool) -> UInt64 {
            var value = first ? delta / damp : delta / 2
            value += value / count
            var k: UInt64 = 0
            while value > ((base - tMin) * tMax) / 2 {
                value /= base - tMin
                k += base
            }
            return k + (base - tMin + 1) * value / (value + skew)
        }
        while handled < UInt64(points.count) {
            guard let next = points.filter({ $0 >= n }).min() else { return nil }
            delta += (next - n) * (handled + 1)
            n = next
            for point in points {
                if point < n { delta += 1 }
                if point == n {
                    var q = delta
                    var k = base
                    while true {
                        let t = k <= bias ? tMin : (k >= bias + tMax ? tMax : k - bias)
                        if q < t { break }
                        output.append(digit(t + (q - t) % (base - t)))
                        q = (q - t) / (base - t)
                        k += base
                    }
                    output.append(digit(q))
                    bias = adapt(delta, handled + 1, handled == basicCount)
                    delta = 0
                    handled += 1
                }
            }
            delta += 1
            n += 1
        }
        return String(decoding: output, as: UTF8.self)
    }
}
