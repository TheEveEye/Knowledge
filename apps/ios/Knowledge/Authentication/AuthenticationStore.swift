import AuthenticationServices
import Foundation
import Observation
import SwiftUI

@MainActor @Observable
final class AuthenticationStore {
    private var accounts: [StoredChatGPTAccount] = []
    private(set) var message: String?
    private var operationInProgress = false

    @ObservationIgnored private let storage = KeychainCredentialStore()
    @ObservationIgnored private let client = ChatGPTAPIClient()
    @ObservationIgnored private let browser = OAuthBrowserSession()

    func setWebAuthenticationSession(_ session: WebAuthenticationSession) {
        browser.webAuthenticationSession = session
    }

    /// The server owns rotation after a successful authenticated handoff. Do not revoke this grant.
    func relinquishCloudConnection(_ clientID: String) throws {
        guard var saved = accounts.first(where: { $0.clientID == clientID }) else { return }
        saved.credentials = nil; saved.pendingRefresh = nil
        try storage.saveAccount(saved)
        try storage.clearLegacyActiveAccountID()
        upsert(saved); message = nil
    }

    /// Only a new authorization can be handed to the server.
    func signIn() async -> StoredChatGPTAccount? {
        guard !operationInProgress else { return nil }
        operationInProgress = true
        defer { operationInProgress = false }
        message = nil
        return await Task { [weak self] () -> StoredChatGPTAccount? in
            guard let self else { return nil }
            do {
                let hostID = try storage.hostID()
                try storage.clearLegacyRegistrationID()
                try Task.checkCancellation()
                let endpoint = try await client.authorizationEndpoint()
                try Task.checkCancellation()
                let authorization = try await browser.authorize(.init(
                    authorizationEndpoint: endpoint, hostID: hostID))
                try Task.checkCancellation()
                let response = try await client.exchange(authorization)
                guard let token = response.idToken else { throw AuthenticationError.invalidResponse }
                let identity = try await client.verifyIdentity(idToken: token, clientID: authorization.clientID, nonce: authorization.nonce)
                try Task.checkCancellation()
                let existing = accounts.first { $0.clientID == authorization.clientID }
                if let existing, existing.identity.issuer != identity.issuer || existing.identity.subject != identity.subject {
                    throw AuthenticationError.invalidIdentity
                }
                let label = existing?.label ?? "Account \((accounts.compactMap { Int($0.label.dropFirst(8)) }.max() ?? 0) + 1)"
                let account = StoredChatGPTAccount(clientID: authorization.clientID, identity: identity, label: label, credentials: response)
                try storage.saveAccount(account)
                upsert(account)
                return account
            } catch {
                if !(error is CancellationError), error as? AuthenticationError != .canceled {
                    message = safeMessage(error)
                }
                return nil
            }
        }.value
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
