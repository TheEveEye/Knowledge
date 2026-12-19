import Foundation
import Security

@MainActor
final class KeychainCredentialStore {
    private let service = "dev.kiwiapps.knowledge.chatgpt"
    private let accountPrefix = "account."

    func hostID() throws -> String {
        if let data = try read("host-id") {
            guard let value = String(data: data, encoding: .utf8), value.hasPrefix("urn:uuid:"),
                  UUID(uuidString: String(value.dropFirst("urn:uuid:".count))) != nil else {
                throw AuthenticationError.storage(errSecDecode)
            }
            return value
        }
        let value = "urn:uuid:" + UUID().uuidString.lowercased()
        try write(Data(value.utf8), account: "host-id")
        return value
    }

    func saveAccount(_ account: StoredChatGPTAccount) throws {
        guard ChatGPTConfiguration.validClientID(account.clientID) else { throw AuthenticationError.storage(errSecParam) }
        guard let data = try? JSONEncoder().encode(account) else { throw AuthenticationError.storage(errSecParam) }
        try write(data, account: accountPrefix + account.clientID)
    }

    func clearLegacyActiveAccountID() throws { try remove("active-account") }
    func clearLegacyRegistrationID() throws { try remove("pending-registration") }

    private func remove(_ account: String) throws {
        let status = SecItemDelete(baseQuery(account: account) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw AuthenticationError.storage(status) }
    }

    private func read(_ account: String) throws -> Data? {
        var query = baseQuery(account: account)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess else { throw AuthenticationError.storage(status) }
        guard let data = result as? Data else { throw AuthenticationError.storage(errSecDecode) }
        return data
    }

    private func write(_ data: Data, account: String) throws {
        let query = baseQuery(account: account)
        let attributes: [String: Any] = [
            kSecValueData as String: data,
            // Imports may refresh and persist rotating credentials while the screen is locked.
            // Non-credential installation metadata still requires an unlocked device.
            kSecAttrAccessible as String: account.hasPrefix(accountPrefix)
                ? kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly : kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        ]
        var status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(query.merging(attributes) { _, new in new } as CFDictionary, nil)
            if status == errSecDuplicateItem { status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary) }
        }
        guard status == errSecSuccess else { throw AuthenticationError.storage(status) }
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
