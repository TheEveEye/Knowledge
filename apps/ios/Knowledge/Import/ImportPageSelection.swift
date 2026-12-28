import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// The order here is also the order in the upload manifest.
struct ImportPageSelection<Page: Hashable, Content: View>: View {
    @Binding var pages: [Page]
    @ViewBuilder let content: (Page, Int) -> Content

    var body: some View {
        ForEach(Array(pages.enumerated()), id: \.element) { index, page in
            HStack {
                content(page, index + 1)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Menu {
                    if index > 0 {
                        Button("Move up", systemImage: "arrow.up") { move(page, by: -1) }
                    }
                    if index + 1 < pages.count {
                        Button("Move down", systemImage: "arrow.down") { move(page, by: 1) }
                    }
                    Button("Remove", systemImage: "minus.circle", role: .destructive) {
                        pages.removeAll { $0 == page }
                    }
                } label: {
                    Label("Page \(index + 1) actions", systemImage: "ellipsis.circle")
                        .labelStyle(.iconOnly)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(.rect)
                }
                .buttonStyle(.borderless)
            }
        }
        .onMove { pages.move(fromOffsets: $0, toOffset: $1) }
        .onDelete { pages.remove(atOffsets: $0) }
    }

    private func move(_ page: Page, by amount: Int) {
        guard let index = pages.firstIndex(of: page), pages.indices.contains(index + amount) else { return }
        pages.swapAt(index, index + amount)
    }
}

struct ImportPhotoSelection: View {
    @Binding var selection: [PhotosPickerItem]
    @State private var thumbnails: [PhotosPickerItem: ImportThumbnail] = [:]

    var body: some View {
        PhotosPicker(selection: $selection, maxSelectionCount: 32, selectionBehavior: .ordered,
                     matching: .images, preferredItemEncoding: .current) {
            Label {
                Text(selection.isEmpty ? "Choose photos" : "Change photos").foregroundStyle(Color(.label))
            } icon: { Image(systemName: "photo.on.rectangle") }
        }
        .task(id: selection) {
            // Load one small preview at a time, only for the selected items.
            let pages = selection
            thumbnails = thumbnails.filter { pages.contains($0.key) }
            for page in pages where thumbnails[page] == nil {
                guard !Task.isCancelled else { return }
                let thumbnail = try? await page.loadTransferable(type: ImportThumbnail.self)
                guard !Task.isCancelled, selection.contains(page) else { return }
                thumbnails[page] = thumbnail
            }
        }
        ImportPageSelection(pages: $selection) { item, number in
            HStack {
                Group {
                    if let image = thumbnails[item]?.image {
                        Image(decorative: image, scale: 1).resizable().scaledToFit()
                    } else {
                        Image(systemName: "photo").foregroundStyle(.secondary)
                    }
                }
                .frame(width: 56, height: 64)
                .accessibilityHidden(true)
                Text("Page \(number)")
            }
        }
    }
}

nonisolated private struct ImportThumbnail: Transferable {
    let image: CGImage

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType: .image) { file in
            // The picker owns this URL. Decode at thumbnail size before it expires.
            let size = try file.file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
            guard size <= 25 * 1024 * 1024,
                  let image = photoThumbnail(try Data(contentsOf: file.file, options: .mappedIfSafe),
                                             allowing: [.jpeg, .png, .heic, .heif], maxPixelSize: 192) else {
                throw CocoaError(.fileReadCorruptFile)
            }
            return ImportThumbnail(image: image)
        }
    }
}
