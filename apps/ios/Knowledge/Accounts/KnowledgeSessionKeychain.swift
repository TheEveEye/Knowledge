import Foundation
import Security

@MainActor
final class KnowledgeSessionKeychain {
    private let items = KeychainItems(service: "dev.kiwiapps.knowledge.account") { _ in KnowledgeAccountError.storage }
    private let account = KnowledgeAccountClient.isLocal ? "local-simulator-session" : "session"

    func load() throws -> KnowledgeCredentials? {
        guard let data = try items.read(account) else { return nil }
        guard let credentials = try? JSONDecoder().decode(KnowledgeCredentials.self, from: data),
              !credentials.token.isEmpty, credentials.token.count <= 4096 else { throw KnowledgeAccountError.storage }
        return credentials
    }

    func save(_ credentials: KnowledgeCredentials) throws {
        try items.write(JSONEncoder().encode(credentials), account: account, accessibility: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly)
    }

    func clear() throws {
        try items.remove(account)
    }
}
