import CoreGraphics
import SwiftUI
import UniformTypeIdentifiers

/// The box is an estimate on the displayed original. Keep the whole page
/// visible so a poor location never supplies false precision or hides context.
struct CloudSourceRegion: View {
    let sourceID: UUID
    let page: Int
    let isPhoto: Bool
    let segment: SourceSegment?
    var additional: [SourceSegment] = []
    var fullPageOnly = false

    @Environment(CloudLibraryStore.self) private var library
    @State private var preview: CGImage?
    @State private var request: UUID?
    @State private var error: String?
    @State private var enlarged = false
    @State private var confirming = false

    private func region(for segment: SourceSegment) -> CGRect? {
        guard segment.page == page, segment.reading.value("region").array.count == 4 else { return nil }
        let edges = segment.reading.value("region").array.compactMap { value -> CGFloat? in
            guard case .number(let number) = value, (0...1000).contains(number) else { return nil }
            return CGFloat(number) / 1000
        }
        guard edges.count == 4, edges[0] < edges[2], edges[1] < edges[3] else { return nil }
        return CGRect(x: edges[0], y: edges[1], width: edges[2] - edges[0], height: edges[3] - edges[1])
    }

    var controlsFirst = false

    var body: some View {
        let boxes = ([segment].compactMap { $0 } + additional).compactMap(region)
        if segment == nil || !boxes.isEmpty || fullPageOnly {
            Group {
                if fullPageOnly {
                    control
                    if let error { InlineErrorMessage(message: error) }
                } else if controlsFirst {
                    control
                    if let error { InlineErrorMessage(message: error) }
                    inlinePreview(boxes)
                } else {
                    VStack(alignment: .leading, spacing: 8) {
                        inlinePreview(boxes)
                        control
                        if let error { InlineErrorMessage(message: error) }
                    }
                }
            }
            .sheet(isPresented: $enlarged) {
                DiagramDetail(title: "Page \(page)", original: true) {
                    pageImage(boxes)
                } details: {
                    if !boxes.isEmpty {
                        Text("Highlights show approximate locations on the original page.")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                }
            }
            .confirmationDialog("The original page may show answers or personal notes.", isPresented: $confirming,
                                titleVisibility: .visible) {
                Button("Show page \(page)") {
                    if preview != nil { enlarged = true }
                    else { error = nil; request = UUID() }
                }
            }
        }
    }

    @ViewBuilder private func inlinePreview(_ regions: [CGRect]) -> some View {
        if preview != nil {
            Button { enlarged = true } label: {
                VStack(alignment: .leading, spacing: 8) {
                    pageImage(regions)
                    Label("Enlarge page", systemImage: "plus.magnifyingglass").font(.subheadline)
                }
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Enlarge page \(page)")
        }
    }

    @ViewBuilder private func pageImage(_ regions: [CGRect]) -> some View {
        if let preview {
            Image(decorative: preview, scale: 1)
                .resizable()
                .scaledToFit()
                .overlay {
                    Canvas { context, size in
                        var path = Path()
                        for box in regions {
                            path.addRect(CGRect(x: size.width * box.minX, y: size.height * box.minY,
                                                width: size.width * box.width, height: size.height * box.height))
                        }
                        context.fill(path, with: .color(.accentColor.opacity(0.10)))
                        context.stroke(path, with: .color(.accentColor), lineWidth: 1.5)
                    }
                    .allowsHitTesting(false)
                }
                .accessibilityHidden(true)
        }
    }

    private var control: some View {
        Button {
            if fullPageOnly { confirming = true }
            else if preview != nil { preview = nil }
            else { error = nil; request = UUID() }
        } label: {
            let title = segment == nil ? "Preview page \(page)" : "Locate on page \(page)"
            let action = fullPageOnly ? "Show full page \(page)" : preview == nil ? title : "Hide page"
            ActionProgressLabel(title: request != nil ? "Opening page…" : action,
                                systemImage: segment == nil ? "doc" : "doc.viewfinder", isBusy: request != nil)
                .foregroundStyle(Color(.label))
                .frame(maxWidth: controlsFirst ? .infinity : nil, minHeight: controlsFirst ? 44 : nil, alignment: .leading)
                .contentShape(.rect)
        }
        .buttonStyle(.borderless)
        .disabled(request != nil)
        .task(id: request) {
            guard let token = request else { return }
            defer { if token == request { request = nil } }
            do {
                let source = try await library.sourceBytes(sourceID.uuidString.lowercased(), page: isPhoto ? page : nil)
                try Task.checkCancellation()
                let image = await Self.render(data: source.data, page: page, isPhoto: isPhoto)
                try Task.checkCancellation()
                guard let image else { throw KnowledgeAccountError.invalidResponse }
                preview = image
                if fullPageOnly { enlarged = true }
            } catch is CancellationError {
            } catch {
                if !Task.isCancelled { self.error = "Couldn’t preview this page. Open the original to check it." }
            }
        }
    }

    @concurrent nonisolated static func render(data: Data, page: Int, isPhoto: Bool, maximum: Int = 1800) async -> CGImage? {
        guard !Task.isCancelled, maximum > 0 else { return nil }
        if isPhoto {
            return photoThumbnail(data, allowing: [.jpeg, .png, .heic, .heif], maxPixelSize: maximum)
        }
        guard let provider = CGDataProvider(data: data as CFData), let document = CGPDFDocument(provider),
              let sheet = document.page(at: page) else { return nil }
        let bounds = sheet.getBoxRect(.cropBox)
        guard bounds.width.isFinite, bounds.height.isFinite, bounds.width > 0, bounds.height > 0 else { return nil }
        let ratio = CGFloat(maximum) / max(bounds.width, bounds.height)
        let rotated = !sheet.rotationAngle.isMultiple(of: 180)
        guard ratio.isFinite else { return nil }
        let width = Int(((rotated ? bounds.height : bounds.width) * ratio).rounded())
        let height = Int(((rotated ? bounds.width : bounds.height) * ratio).rounded())
        guard width > 0, height > 0,
              let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                                      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
        else { return nil }
        let canvas = CGRect(x: 0, y: 0, width: width, height: height)
        context.setFillColor(gray: 1, alpha: 1)
        context.fill(canvas)
        // getDrawingTransform can shrink a page but won't enlarge it. Apply
        // point-to-pixel scaling separately so the whole page and its normalized
        // evidence box stay aligned, including on rotated or small PDFs.
        let pageSize = rotated ? CGSize(width: bounds.height, height: bounds.width) : bounds.size
        context.scaleBy(x: canvas.width / pageSize.width, y: canvas.height / pageSize.height)
        context.concatenate(sheet.getDrawingTransform(.cropBox, rect: CGRect(origin: .zero, size: pageSize),
                                                      rotate: 0, preserveAspectRatio: true))
        context.drawPDFPage(sheet)
        return context.makeImage()
    }
}
