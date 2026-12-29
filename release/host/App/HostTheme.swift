import Foundation

#if canImport(UIKit)
import QuantumLeapUI
import SwiftUI
import UIKit

/// Brand colors shared by every host screen. Everything else uses the system semantic colors.
enum HostTheme {
    /// Tint for text and symbols.
    static let accent = Color.adaptive(light: RGBAColor(red: 0.310, green: 0.275, blue: 0.898), dark: RGBAColor(red: 0.506, green: 0.549, blue: 0.973))
    /// Fill behind white text, so it stays darker than `accent` in Dark Mode.
    static let buttonFill = Color.adaptive(light: RGBAColor(red: 0.310, green: 0.275, blue: 0.898), dark: RGBAColor(red: 0.357, green: 0.322, blue: 0.941))
    /// Supporting text that must stay readable at small sizes. The system secondary color is below 4.5:1 on light surfaces.
    static let supportingText = Color.primary.opacity(0.72)
    static let surface = Color(uiColor: .secondarySystemGroupedBackground)
    static let canvas = Color(uiColor: .systemGroupedBackground)
    /// Hairline that keeps the app icon distinct from a dark surface.
    static let brandRing = Color.adaptive(light: UIColor(white: 0, alpha: 0.06), dark: UIColor(white: 1, alpha: 0.18))
}
#endif
