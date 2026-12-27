import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

func requireCondition(_ condition: Bool, _ message: String) {
    if !condition {
        FileHandle.standardError.write(Data((message + "\n").utf8))
        exit(1)
    }
}

let renderer = CommandLine.arguments[1]
let directory = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
let sourceURL = directory.appendingPathComponent("source.png")
let output = directory.appendingPathComponent("output", isDirectory: true)
let colorSpace = CGColorSpace(name: CGColorSpace.sRGB)!
let bitmapInfo = CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue
let fixture = CGContext(data: nil, width: 1024, height: 1024, bitsPerComponent: 8,
                        bytesPerRow: 4096, space: colorSpace, bitmapInfo: bitmapInfo)!
fixture.setFillColor(CGColor(colorSpace: colorSpace, components: [34.0 / 255, 85.0 / 255, 170.0 / 255, 1])!)
fixture.fill(CGRect(x: 0, y: 0, width: 1024, height: 1024))
fixture.clear(CGRect(x: 0, y: 0, width: 512, height: 512))
let destination = CGImageDestinationCreateWithURL(sourceURL as CFURL, UTType.png.identifier as CFString, 1, nil)!
CGImageDestinationAddImage(destination, fixture.makeImage()!, nil)
requireCondition(CGImageDestinationFinalize(destination), "Cannot write fixture")

let process = Process()
process.executableURL = URL(fileURLWithPath: "/usr/bin/swift")
process.arguments = [renderer, output.path, sourceURL.path]
try process.run()
process.waitUntilExit()
requireCondition(process.terminationStatus == 0, "Renderer failed")

for size in [48, 96, 128, 1024] {
    let source = CGImageSourceCreateWithURL(output.appendingPathComponent("icon-\(size).png") as CFURL, nil)!
    let image = CGImageSourceCreateImageAtIndex(source, 0, nil)!
    requireCondition(image.width == size && image.height == size, "Incorrect dimensions")
    let context = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8,
                            bytesPerRow: size * 4, space: colorSpace, bitmapInfo: bitmapInfo)!
    context.draw(image, in: CGRect(x: 0, y: 0, width: size, height: size))
    let pixels = context.data!.assumingMemoryBound(to: UInt8.self)
    let clearOffset = ((size * 3 / 4) * size + size / 4) * 4
    let colorOffset = ((size * 3 / 4) * size + size * 3 / 4) * 4
    let clearPixel = Array(UnsafeBufferPointer(start: pixels + clearOffset, count: 4))
    let colorPixel = Array(UnsafeBufferPointer(start: pixels + colorOffset, count: 4))
    requireCondition(clearPixel == [0, 0, 0, 255], "Transparency was not flattened onto black: \(clearPixel)")
    requireCondition(colorPixel == [34, 85, 170, 255], "Supplied artwork was not preserved: \(colorPixel)")
}

for size in [48, 96, 128, 1024] {
    let imageURL = output.appendingPathComponent("extension-icon-\(size).png")
    requireCondition(FileManager.default.fileExists(atPath: imageURL.path), "Missing transparent extension icon")
    let source = CGImageSourceCreateWithURL(imageURL as CFURL, nil)!
    let image = CGImageSourceCreateImageAtIndex(source, 0, nil)!
    requireCondition(image.width == size && image.height == size, "Incorrect extension dimensions")
    let context = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8,
                            bytesPerRow: size * 4, space: colorSpace, bitmapInfo: bitmapInfo)!
    context.draw(image, in: CGRect(x: 0, y: 0, width: size, height: size))
    let pixels = context.data!.assumingMemoryBound(to: UInt8.self)
    let clearOffset = ((size * 3 / 4) * size + size / 4) * 4
    let colorOffset = ((size * 3 / 4) * size + size * 3 / 4) * 4
    let clearPixel = Array(UnsafeBufferPointer(start: pixels + clearOffset, count: 4))
    let colorPixel = Array(UnsafeBufferPointer(start: pixels + colorOffset, count: 4))
    requireCondition(clearPixel == [0, 0, 0, 0], "Extension transparency was flattened: \(clearPixel)")
    requireCondition(colorPixel == [34, 85, 170, 255], "Extension artwork changed: \(colorPixel)")
}

print("All sizes preserve artwork, opaque app icons and transparent extension icons")
