import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

let directory = URL(fileURLWithPath: CommandLine.arguments.dropFirst().first ?? "release/assets", isDirectory: true)
try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

let sourceURL = CommandLine.arguments.count > 2
    ? URL(fileURLWithPath: CommandLine.arguments[2])
    : URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("icon-source.png")
guard let source = CGImageSourceCreateWithURL(sourceURL as CFURL, nil),
      let sourceImage = CGImageSourceCreateImageAtIndex(source, 0, nil),
      sourceImage.width == 1024, sourceImage.height == 1024
else {
    fatalError("Expected a readable 1024 x 1024 icon source")
}

for size in [48, 96, 128, 1024] {
    guard let context = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8,
                                  bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                  bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
    else {
        fatalError("Cannot create icon context")
    }
    let bounds = CGRect(x: 0, y: 0, width: size, height: size)
    context.setFillColor(CGColor(gray: 0, alpha: 1))
    context.fill(bounds)
    context.interpolationQuality = .high
    context.draw(sourceImage, in: bounds)
    let url = directory.appendingPathComponent("icon-\(size).png")
    guard let image = context.makeImage(),
          let destination = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)
    else {
        fatalError("Cannot encode icon")
    }
    CGImageDestinationAddImage(destination, image, nil)
    guard CGImageDestinationFinalize(destination) else { fatalError("Cannot save icon") }

    guard let extensionContext = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8,
                                           bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                           bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue)
    else {
        fatalError("Cannot create extension icon context")
    }
    extensionContext.interpolationQuality = .high
    extensionContext.draw(sourceImage, in: bounds)
    let extensionURL = directory.appendingPathComponent("extension-icon-\(size).png")
    guard let extensionImage = extensionContext.makeImage(),
          let extensionDestination = CGImageDestinationCreateWithURL(extensionURL as CFURL, UTType.png.identifier as CFString, 1, nil)
    else {
        fatalError("Cannot encode extension icon")
    }
    CGImageDestinationAddImage(extensionDestination, extensionImage, nil)
    guard CGImageDestinationFinalize(extensionDestination) else { fatalError("Cannot save extension icon") }
}
