import AuthenticationServices
import Foundation
import Observation
import SwiftUI

@MainActor @Observable
final class AuthenticationStore {
    private var accounts: [StoredChatGPTAccount] = []
    private(set) var message: String?
    private(set) var retryClientID: String?
    private(set) var confirmedConnectionID: UUID?
    private var identityExpiry: Date?
    private(set) var operationInProgress = false

    @ObservationIgnored private let storage = KeychainCredentialStore()
    @ObservationIgnored private let client = ChatGPTAPIClient()
    @ObservationIgnored private let browser = OAuthBrowserSession()

    func setWebAuthenticationSession(_ session: WebAuthenticationSession) {
        browser.webAuthenticationSession = session
    }

    func connect(existingLabels: Set<String>, handoff: (StoredChatGPTAccount, ChatGPTCredentials) async throws -> UUID) async throws -> UUID? {
        guard !operationInProgress else { return nil }
        operationInProgress = true
        defer { operationInProgress = false }
        message = nil
        if confirmedConnectionID == nil {
            var pending = accounts.first { $0.clientID == retryClientID }
            if pending?.credentials == nil { pending = await signIn(existingLabels: existingLabels) }
            guard var account = pending, let credentials = account.credentials else { return nil }
            do { confirmedConnectionID = try await handoff(account, credentials) }
            catch let failure as CloudFailure where failure.code == "INVALID_CONNECTION" && identityExpiry.map({ $0 <= Date() }) == true {
                account.credentials = nil
                upsert(account)
                try storage.saveAccount(account)
                throw failure
            }
            // The server owns the grant now. Retry only local cleanup if a Keychain write fails.
            account.credentials = nil
            upsert(account)
        }
        guard let id = confirmedConnectionID, let saved = accounts.first(where: { $0.clientID == retryClientID }) else {
            throw AuthenticationError.invalidResponse
        }
        try storage.saveAccount(saved)
        try storage.clearLegacyActiveAccountID()
        confirmedConnectionID = nil
        retryClientID = nil
        identityExpiry = nil
        return id
    }

    /// Only a new authorization can be handed to the server.
    private func signIn(existingLabels: Set<String>) async -> StoredChatGPTAccount? {
        do {
            let hostID = try storage.hostID()
            try storage.clearLegacyRegistrationID()
            try Task.checkCancellation()
            let endpoint = try await client.authorizationEndpoint()
            try Task.checkCancellation()
            let authorization = try await browser.authorize(.init(
                authorizationEndpoint: endpoint, hostID: hostID, registeredClientID: retryClientID))
            retryClientID = authorization.clientID
            try Task.checkCancellation()
            let response = try await client.exchange(authorization)
            let verified = try await client.verifyIdentity(idToken: response.idToken, clientID: authorization.clientID, nonce: authorization.nonce)
            try Task.checkCancellation()
            let existing = accounts.first { $0.clientID == authorization.clientID }
            if let existing, existing.identity.issuer != verified.identity.issuer || existing.identity.subject != verified.identity.subject {
                throw AuthenticationError.invalidIdentity
            }
            let labels = existingLabels.union(accounts.map(\.label))
            var number = 1
            while labels.contains("Account \(number)") { number += 1 }
            let label = existing?.label ?? "Account \(number)"
            let usable = response.planEnabled && response.refreshToken?.isEmpty == false && response.expiresAt != nil
            let account = StoredChatGPTAccount(clientID: authorization.clientID, identity: verified.identity, label: label, credentials: usable ? response : nil)
            try storage.saveAccount(account)
            identityExpiry = verified.expiresAt
            upsert(account)
            if !usable { message = "Authorize ChatGPT plan access to connect." }
            return account
        } catch {
            if error as? AuthenticationError == .oauth("invalid_client") { retryClientID = nil }
            if !(error is CancellationError), error as? AuthenticationError != .canceled { message = safeMessage(error) }
            return nil
        }
    }

    private func upsert(_ account: StoredChatGPTAccount) {
        if let index = accounts.firstIndex(where: { $0.clientID == account.clientID }) { accounts[index] = account }
        else { accounts.append(account) }
    }

    private func safeMessage(_ error: any Error) -> String {
        if let authError = error as? AuthenticationError { return authError.localizedDescription }
        return "Your ChatGPT connection could not be completed. Check your connection and try again."
    }
}
