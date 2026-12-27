import Foundation

private func nativeIsJSSpace(_ scalar: Unicode.Scalar) -> Bool {
    switch scalar.value {
        case 0x09 ... 0x0D, 0x20, 0xA0, 0x1680, 0x2000 ... 0x200A, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF: true
        default: false
    }
}

enum NativeOrigin {
    private static let localSuffixes: Set<String> = ["localhost", "local", "internal", "home", "lan"]
    /// Code points the URL standard (UTS #46) removes from a host.
    private static let ignorable: Set<UInt32> = .init([0xAD, 0x34F, 0x115F, 0x1160, 0x17B4, 0x17B5, 0x200B, 0x3164, 0xFEFF, 0xFFA0])
        .union(0x180B ... 0x180F).union(0x2060 ... 0x2064).union(0x206A ... 0x206F).union(0xFE00 ... 0xFE0F)
        .union(0x1BCA0 ... 0x1BCA3).union(0x1D173 ... 0x1D17A).union(0xE0100 ... 0xE01EF)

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
            hostScalars = Array(authority[authority.startIndex ..< colon])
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
                case 48 ... 57: byte - 48
                case 65 ... 70: byte - 55
                case 97 ... 102: byte - 87
                default: nil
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
        let folded = kept.precomposedStringWithCompatibilityMapping.lowercased()
        // Dots are replaced and split as scalars: a combining mark after a dot would hide it inside one Character.
        let mapped = folded.unicodeScalars.map { $0.value == 0x3002 ? "." : $0 }
        // Only a sigma typed as final may stay final; browsers map every other form to the medial letter.
        func finalSigmas(_ text: String) -> Int { text.unicodeScalars.filter { $0.value == 0x3C2 }.count }
        guard finalSigmas(folded) == finalSigmas(kept) else { throw failure }
        // Browsers pass an all-ASCII host through and only inspect encoded labels next to a non-ASCII one.
        let inspectsLabels = decoded.unicodeScalars.contains { $0.value >= 128 }
        var labels: [String] = []
        var shown: [[Unicode.Scalar]] = []
        for part in mapped.split(separator: ".", omittingEmptySubsequences: false) {
            let scalars = Array(part)
            guard !scalars.isEmpty else { throw failure }
            let label = String(String.UnicodeScalarView(scalars))
            if scalars.allSatisfy({ $0.value < 128 }) {
                labels.append(label)
                guard inspectsLabels, isEncoded(scalars) else { shown.append(scalars); continue }
                guard let original = decodedLabel(label), isMappedLabel(original) else { throw failure }
                shown.append(original)
            } else {
                guard !isEncoded(scalars), isMappedLabel(scalars), let encoded = punycode(scalars.map(\.value)) else { throw failure }
                labels.append("xn--" + encoded)
                shown.append(scalars)
            }
        }
        guard !inspectsLabels || followsBidiRule(shown), labels.count >= 2 else { throw failure }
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

    /// Refuses a label that a browser would reject or map differently, so a stored origin always matches its page.
    private static func isMappedLabel(_ label: [Unicode.Scalar]) -> Bool {
        switch label.first?.properties.generalCategory {
            case nil, .nonspacingMark, .spacingMark, .enclosingMark: return false // a label never starts with a combining mark
            default: break
        }
        return label.indices.allSatisfy { index in
            let scalar = label[index]
            switch scalar.value {
                case 0xDF, 0x3C2: return true // sharp s and final sigma stay distinct in host names
                case 0x200C, 0x200D:
                    guard index > 0 else { return false }
                    if label[index - 1].properties.canonicalCombiningClass == .virama { return true }
                    return scalar.value == 0x200C && separatesJoinedLetters(label, at: index)
                default: break
            }
            switch scalar.properties.generalCategory {
                case .control, .format, .privateUse, .surrogate, .unassigned, .lineSeparator, .paragraphSeparator, .spaceSeparator: return false
                default: return !scalar.properties.changesWhenNFKCCaseFolded
            }
        }
    }

    /// The zero-width non-joiner rule of RFC 5892 for every cursive script, from Arabic and Syriac to Mongolian.
    private static func separatesJoinedLetters(_ label: [Unicode.Scalar], at index: Int) -> Bool {
        matches(joinsForward, label[..<index]) && matches(joinsBackward, label[(index + 1)...])
    }

    /// The Bidi rule of RFC 5893: one right-to-left label holds every label of the host to it.
    private static func followsBidiRule(_ labels: [[Unicode.Scalar]]) -> Bool {
        guard labels.contains(where: { !matches(leftToRightOnly, $0[...]) }) else { return true }
        return labels.allSatisfy { matches(leftToRightLabel, $0[...]) || matches(rightToLeftLabel, $0[...]) }
    }

    // Swift exposes neither joining types nor bidi classes, so the system ICU tables answer through its regular expressions.
    // Possessive quantifiers keep every match linear in the label length, and a missing expression refuses the host.
    private static let joinsForward = expression(#"[\p{jt=L}\p{jt=D}]\p{jt=T}*+\z"#)
    private static let joinsBackward = expression(#"\A\p{jt=T}*+[\p{jt=R}\p{jt=D}]"#)
    private static let leftToRightOnly = expression(#"\A[^\p{bc=R}\p{bc=AL}\p{bc=AN}]*+\z"#)
    private static let neutral = #"[\p{bc=ES}\p{bc=CS}\p{bc=ET}\p{bc=ON}\p{bc=BN}\p{bc=NSM}]"#
    private static let leftToRightLabel = expression(#"\A\p{bc=L}(?:"# + neutral + #"*+[\p{bc=L}\p{bc=EN}])*+\p{bc=NSM}*+\z"#)
    private static let mixedDigits = #"(?=[^\p{bc=EN}]*+\p{bc=EN})[^\p{bc=AN}]*+\p{bc=AN}"#
    private static let rightToLeftLabel = expression(#"\A(?!"# + mixedDigits + #")[\p{bc=R}\p{bc=AL}](?:"# + neutral
        + #"*+[\p{bc=R}\p{bc=AL}\p{bc=EN}\p{bc=AN}])*+\p{bc=NSM}*+\z"#)

    private static func expression(_ pattern: String) -> NSRegularExpression? { try? NSRegularExpression(pattern: pattern) }

    private static func matches(_ expression: NSRegularExpression?, _ scalars: ArraySlice<Unicode.Scalar>) -> Bool {
        let text = String(String.UnicodeScalarView(scalars))
        return expression?.firstMatch(in: text, range: NSRange(location: 0, length: text.utf16.count)) != nil
    }

    /// Compared by scalar, since a combining mark after the prefix would change its last Character.
    private static func isEncoded(_ label: [Unicode.Scalar]) -> Bool { label.starts(with: "xn--".unicodeScalars) }

    /// The Unicode form of an `xn--` label, or nil unless it is the one canonical encoding of a normalized label.
    private static func decodedLabel(_ label: String) -> [Unicode.Scalar]? {
        let encoded = String(label.dropFirst(4))
        guard let points = punycodeDecoded(encoded), points.contains(where: { $0 >= 128 }), punycode(points) == encoded else { return nil }
        let scalars = points.compactMap(Unicode.Scalar.init)
        let text = String(String.UnicodeScalarView(scalars))
        guard scalars.count == points.count, !isEncoded(scalars), !scalars.contains("\u{3002}"), // a dot in disguise
              Array(text.precomposedStringWithCanonicalMapping.unicodeScalars) == scalars else { return nil }
        return scalars
    }

    private static let base: UInt64 = 36, tMin: UInt64 = 1, tMax: UInt64 = 26, skew: UInt64 = 38, damp: UInt64 = 700

    private static func adapt(_ delta: UInt64, _ count: UInt64, _ first: Bool) -> UInt64 {
        var value = first ? delta / damp : delta / 2
        value += value / count
        var k: UInt64 = 0
        while value > ((base - tMin) * tMax) / 2 {
            value /= base - tMin
            k += base
        }
        return k + (base - tMin + 1) * value / (value + skew)
    }

    private static func punycodeDecoded(_ encoded: String) -> [UInt32]? {
        let bytes = Array(encoded.utf8)
        let hyphen = bytes.lastIndex(of: 45)
        var output = bytes[..<(hyphen ?? 0)].map { UInt32($0) }
        var rest = bytes[(hyphen.map { $0 + 1 } ?? 0)...]
        let limit: UInt64 = 1 << 40 // far above any real delta, far below overflow
        var n: UInt64 = 128, position: UInt64 = 0, bias: UInt64 = 72
        while !rest.isEmpty {
            let start = position
            var weight: UInt64 = 1
            var k = base
            while true {
                guard let byte = rest.popFirst() else { return nil }
                let digit: UInt64
                switch byte {
                    case 97 ... 122: digit = UInt64(byte) - 97
                    case 48 ... 57: digit = UInt64(byte) - 22
                    default: return nil
                }
                position += digit * weight
                guard position < limit else { return nil }
                let t = k <= bias ? tMin : (k >= bias + tMax ? tMax : k - bias)
                if digit < t { break }
                weight *= base - t
                guard weight < limit else { return nil }
                k += base
            }
            let count = UInt64(output.count) + 1
            bias = adapt(position - start, count, start == 0)
            n += position / count
            guard n <= 0x10FFFF else { return nil }
            position %= count
            output.insert(UInt32(n), at: Int(position))
            position += 1
        }
        return output
    }

    private static func punycode(_ label: [UInt32]) -> String? {
        var n: UInt64 = 128, delta: UInt64 = 0, bias: UInt64 = 72
        let points = label.map { UInt64($0) }
        var output: [UInt8] = points.filter { $0 < 128 }.map { UInt8($0) }
        let basicCount = UInt64(output.count)
        var handled = basicCount
        if basicCount > 0 { output.append(45) }
        func digit(_ value: UInt64) -> UInt8 { value < 26 ? UInt8(97 + value) : UInt8(22 + value) }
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
