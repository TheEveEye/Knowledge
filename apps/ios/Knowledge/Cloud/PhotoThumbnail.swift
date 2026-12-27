import Foundation
import ImageIO
import UniformTypeIdentifiers

nonisolated func photoThumbnail(_ data: Data, allowing types: [UTType], maxPixelSize: Int) -> CGImage? {
    let identifiers = types.map(\.identifier)
    var options: [CFString: Any] = [kCGImageSourceShouldCache: false]
    if #available(iOS 27, *) {
        options[kCGImageSourceAllowableTypes] = identifiers
    }
    guard let source = CGImageSourceCreateWithData(data as CFData, options as CFDictionary) else { return nil }
    if #unavailable(iOS 27) {
        // ImageIO on iOS 26 has no per-source allow list. Check the detected format before decoding pixels.
        guard let type = CGImageSourceGetType(source), identifiers.contains(type as String) else { return nil }
    }
    return CGImageSourceCreateThumbnailAtIndex(source, 0, [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
        kCGImageSourceShouldCacheImmediately: true
    ] as CFDictionary)
}
