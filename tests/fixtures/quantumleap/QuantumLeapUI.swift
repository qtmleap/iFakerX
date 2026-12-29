// The declarations of QuantumLeapUI 1.6.0 that the app uses, with their real signatures. CI builds against the package itself.
import SwiftUI
import UIKit

public struct RGBAColor: Sendable, Hashable {
    public let red: Double
    public let green: Double
    public let blue: Double
    public let alpha: Double

    public nonisolated init(red: Double, green: Double, blue: Double, alpha: Double = 1) {
        self.red = red
        self.green = green
        self.blue = blue
        self.alpha = alpha
    }
}

public extension Color {
    nonisolated static func adaptive(light _: RGBAColor, dark _: RGBAColor) -> Color { .clear }
    nonisolated static func adaptive(light _: UIColor, dark _: UIColor) -> Color { .clear }
}
