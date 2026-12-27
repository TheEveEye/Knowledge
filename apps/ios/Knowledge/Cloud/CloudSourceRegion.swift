import CoreGraphics
import ImageIO
import SwiftUI
import UniformTypeIdentifiers

/// The box is an estimate on the displayed original. Keep the whole page
/// visible so a poor location never supplies false precision or hides context.
struct CloudSourceRegion: View {
    let sourceID: UUID
    let page: Int
    let isPhoto: Bool
    let segment: SourceSegment

    @Environment(CloudLibraryStore.self) private var library
    @State private var preview: CGImage?
    @State private var request: UUID?
    @State private var error: String?

    private var region: CGRect? {
        let edges = segment.reading.value("region").array.compactMap { value -> CGFloat? in
            guard case .number(let number) = value, (0...1000).contains(number) else { return nil }
            return CGFloat(number) / 1000
        }
        guard edges.count == 4, edges[0] < edges[2], edges[1] < edges[3] else { return nil }
        return CGRect(x: edges[0], y: edges[1], width: edges[2] - edges[0], height: edges[3] - edges[1])
    }

    var body: some View {
        if let region {
            VStack(alignment: .leading, spacing: 8) {
                if let preview {
                    Image(decorative: preview, scale: 1)
                        .resizable()
                        .scaledToFit()
                        .overlay {
                            GeometryReader { proxy in
                                let size = proxy.size
                                Rectangle()
                                    .strokeBorder(Color.accentColor, lineWidth: 2)
                                    .background(Color.accentColor.opacity(0.12))
                                    .frame(width: size.width * region.width, height: size.height * region.height)
                                    .position(x: size.width * region.midX, y: size.height * region.midY)
                            }
                        }
                        .accessibilityHidden(true)
                }
                Button {
                    if preview != nil { preview = nil }
                    else { error = nil; request = UUID() }
                } label: {
                    ActionProgressLabel(title: request != nil ? "Opening page…" : preview == nil ? "Locate on page \(page)" : "Hide page",
                                        systemImage: "doc.viewfinder", isBusy: request != nil)
                }
                .buttonStyle(.borderless)
                .disabled(request != nil)
                if let error { InlineErrorMessage(message: error) }
            }
            .task(id: request) {
                guard let token = request else { return }
                defer { if token == request { request = nil } }
                do {
                    let path = "/api/v1/sources/" + sourceID.uuidString.lowercased() + "/download"
                    let data = try await library.client.data(path + (isPhoto ? "?page=\(page)" : ""))
                    try Task.checkCancellation()
                    let image = await Self.render(data: data, page: page, isPhoto: isPhoto)
                    try Task.checkCancellation()
                    guard let image else { throw KnowledgeAccountError.invalidResponse }
                    preview = image
                } catch is CancellationError {
                } catch {
                    if !Task.isCancelled { self.error = "Couldn’t locate this passage. Open the original file to check it." }
                }
            }
        }
    }

    @concurrent nonisolated private static func render(data: Data, page: Int, isPhoto: Bool) async -> CGImage? {
        let maximum = 1800
        if isPhoto {
            let types: [UTType] = [.jpeg, .png, .heic, .heif]
            let options: [CFString: Any] = [kCGImageSourceShouldCache: false, kCGImageSourceAllowableTypes: types.map(\.identifier)]
            guard let source = CGImageSourceCreateWithData(data as CFData, options as CFDictionary) else { return nil }
            return CGImageSourceCreateThumbnailAtIndex(source, 0, [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: maximum,
                kCGImageSourceShouldCacheImmediately: true
            ] as CFDictionary)
        }
        guard let provider = CGDataProvider(data: data as CFData), let document = CGPDFDocument(provider),
              let sheet = document.page(at: page) else { return nil }
        let bounds = sheet.getBoxRect(.cropBox)
        guard bounds.width.isFinite, bounds.height.isFinite, bounds.width > 0, bounds.height > 0 else { return nil }
        let ratio = CGFloat(maximum) / max(bounds.width, bounds.height)
        let rotated = !sheet.rotationAngle.isMultiple(of: 180)
        let width = Int(((rotated ? bounds.height : bounds.width) * ratio).rounded())
        let height = Int(((rotated ? bounds.width : bounds.height) * ratio).rounded())
        guard width > 0, height > 0,
              let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                                      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
        else { return nil }
        let canvas = CGRect(x: 0, y: 0, width: width, height: height)
        context.setFillColor(gray: 1, alpha: 1)
        context.fill(canvas)
        context.concatenate(sheet.getDrawingTransform(.cropBox, rect: canvas, rotate: 0, preserveAspectRatio: true))
        context.drawPDFPage(sheet)
        return context.makeImage()
    }
}
