import Foundation

#if canImport(UIKit)
import SwiftUI
import UIKit

/// Brand colors shared by every host screen. Everything else uses the system semantic colors.
enum HostTheme {
    /// Tint for text and symbols.
    static let accent = adaptive(light: (0.310, 0.275, 0.898), dark: (0.506, 0.549, 0.973))
    /// Fill behind white text, so it stays darker than `accent` in Dark Mode.
    static let buttonFill = adaptive(light: (0.310, 0.275, 0.898), dark: (0.357, 0.322, 0.941))
    /// Supporting text that must stay readable at small sizes. The system secondary color is below 4.5:1 on light surfaces.
    static let supportingText = Color.primary.opacity(0.72)
    static let surface = Color(uiColor: .secondarySystemGroupedBackground)
    static let canvas = Color(uiColor: .systemGroupedBackground)
    /// Hairline that keeps the app icon distinct from a dark surface.
    static let brandRing = Color(uiColor: UIColor { traits in
        traits.userInterfaceStyle == .dark ? UIColor(white: 1, alpha: 0.18) : UIColor(white: 0, alpha: 0.06)
    })

    private static func adaptive(light: (CGFloat, CGFloat, CGFloat), dark: (CGFloat, CGFloat, CGFloat)) -> Color {
        Color(uiColor: UIColor { traits in
            let (red, green, blue) = traits.userInterfaceStyle == .dark ? dark : light
            return UIColor(red: red, green: green, blue: blue, alpha: 1)
        })
    }
}
#endif
