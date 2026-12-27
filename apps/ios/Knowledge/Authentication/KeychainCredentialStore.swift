import Foundation
import Security

@MainActor
final class KeychainCredentialStore {
    private let items = KeychainItems(service: "dev.kiwiapps.knowledge.chatgpt", failure: AuthenticationError.storage)

    func hostID() throws -> String {
        if let data = try items.read("host-id") {
            guard let value = String(data: data, encoding: .utf8), value.hasPrefix("urn:uuid:"),
                  UUID(uuidString: String(value.dropFirst("urn:uuid:".count))) != nil else {
                throw AuthenticationError.storage(errSecDecode)
            }
            return value
        }
        let value = "urn:uuid:" + UUID().uuidString.lowercased()
        try items.write(Data(value.utf8), account: "host-id", accessibility: kSecAttrAccessibleWhenUnlockedThisDeviceOnly)
        return value
    }

    func saveAccount(_ account: StoredChatGPTAccount) throws {
        guard ChatGPTConfiguration.validClientID(account.clientID) else { throw AuthenticationError.storage(errSecParam) }
        guard let data = try? JSONEncoder().encode(account) else { throw AuthenticationError.storage(errSecParam) }
        try items.write(data, account: "account." + account.clientID, accessibility: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly)
    }

    func clearLegacyActiveAccountID() throws { try items.remove("active-account") }
    func clearLegacyRegistrationID() throws { try items.remove("pending-registration") }
}

@MainActor
struct KeychainItems {
    let service: String
    let failure: (OSStatus) -> any Error

    func remove(_ account: String) throws {
        let status = SecItemDelete(baseQuery(account: account) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw failure(status) }
    }

    func read(_ account: String) throws -> Data? {
        var query = baseQuery(account: account)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess else { throw failure(status) }
        guard let data = result as? Data else { throw failure(errSecDecode) }
        return data
    }

    func write(_ data: Data, account: String, accessibility: CFString) throws {
        let query = baseQuery(account: account)
        let attributes: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: accessibility
        ]
        var status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(query.merging(attributes) { _, new in new } as CFDictionary, nil)
            if status == errSecDuplicateItem { status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary) }
        }
        guard status == errSecSuccess else { throw failure(status) }
    }

    private func baseQuery(account: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecAttrSynchronizable as String: false,
            kSecUseDataProtectionKeychain as String: true
        ]
    }
}
