import Foundation

/// Quick Look uses the filename for both its title and the system share sheet.
/// Keep identifiers in a private directory, never in the student's filename.
nonisolated final class SourcePreviewFile: Sendable {
    let url: URL

    private init(url: URL) { self.url = url }

    deinit { remove() }

    func remove() {
        try? FileManager.default.removeItem(at: url.deletingLastPathComponent())
    }

    @concurrent static func make(_ data: Data, title: String, page: Int?, ext: String, in folder: URL) async throws -> SourcePreviewFile {
        guard ["pdf", "txt", "md", "jpg", "png", "heic"].contains(ext), !data.isEmpty else {
            throw CocoaError(.fileReadCorruptFile)
        }
        let directory = folder.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false,
                                                attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
        let preview = SourcePreviewFile(url: directory.appendingPathComponent(filename(title, page: page, ext: ext)))
        try Task.checkCancellation()
        try data.write(to: preview.url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        return preview
    }

    private static func filename(_ title: String, page: Int?, ext: String) -> String {
        let reserved = CharacterSet.controlCharacters.union(CharacterSet(charactersIn: "/\\:"))
        let safe = title.components(separatedBy: reserved).joined(separator: " ").normalizedWhitespace
        let stem = safe.lowercased().hasSuffix("." + ext) ? String(safe.dropLast(ext.count + 1)) : safe
        var limited = ""
        for character in stem {
            guard limited.utf8.count + character.utf8.count <= 160 else { break }
            limited.append(character)
        }
        let name = limited.trimmingCharacters(in: CharacterSet(charactersIn: " ."))
        return (name.isEmpty ? "Source" : name) + (page.map { " – Page \($0)" } ?? "") + "." + ext
    }
}
