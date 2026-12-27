import Foundation
import Observation

@MainActor @Observable
final class KnowledgeAccountStore {
    private(set) var user: KnowledgeUser? {
        didSet {
            if oldValue?.id != user?.id { chatGPTAuthorization = AuthenticationStore() }
        }
    }
    // Keep an uncertain provider handoff retryable across sheets, scoped to this login.
    private(set) var chatGPTAuthorization = AuthenticationStore()
    private(set) var isBusy = false
    private(set) var isRestoring = true
    enum Flow: Equatable {
        case signIn, signUp, recovery
        case verifyEmail(String), resetPassword(String)
    }
    private(set) var flow = Flow.signIn
    private var codeDeadlines: [String: Date] = [:]
    private(set) var nextAttempt = Date.distantPast
    private(set) var message: String?
    private(set) var lastError: KnowledgeAccountError?
    private var credentials: KnowledgeCredentials?
    private var needsKeychainRead = false
    @ObservationIgnored private let client = KnowledgeAccountClient()
    @ObservationIgnored private let keychain = KnowledgeSessionKeychain()
    @ObservationIgnored private var restored = false
    // Held only in memory during verification, never persisted with the session.
    @ObservationIgnored private var pendingPassword: (email: String, password: String)?

    // Keep the form busy while a successful sign-in transitions to the main screen.
    var isSubmitting: Bool { isBusy || user != nil }
    var needsSessionValidation: Bool { needsKeychainRead || (credentials != nil && user == nil) }
    func nextCodeRequest(for email: String) -> Date { codeDeadlines[normalized(email)] ?? .distantPast }

    func cloudCredentials() throws -> KnowledgeCredentials {
        guard let credentials, user?.id == credentials.user.id else { throw KnowledgeAccountError.unauthorized }
        return credentials
    }

    func acceptCloudRenewal(_ token: String?, userID: UUID) throws {
        guard var credentials, user?.id == userID, credentials.user.id == userID else { throw CancellationError() }
        guard let token, !token.isEmpty, token.count <= 4096 else { return }
        credentials.token = token
        try keychain.save(credentials)
        self.credentials = credentials
    }

    func cloudSessionEnded(userID: UUID) {
        guard user?.id == userID else { return }
        user = nil; credentials = nil
        do { try keychain.clear() } catch { show(error) }
    }

    func restore() async {
        guard !restored else { return }
        restored = true
        defer { isRestoring = false }
        needsKeychainRead = true
        await refresh()
    }

    func refresh() async {
        guard !isBusy, needsKeychainRead || credentials != nil else { return }
        isBusy = true
        defer { isBusy = false }
        if needsKeychainRead {
            do {
                let saved = try keychain.load()
                if let saved, saved.origin != client.origin { throw KnowledgeAccountError.storage }
                credentials = saved
                needsKeychainRead = false
                dismissMessage()
            } catch { show(error); return }
        }
        guard let credentials else { return }
        do {
            let updated = try await client.refresh(credentials)
            guard self.credentials?.token == credentials.token else { return }
            try keychain.save(updated)
            self.credentials = updated
            user = updated.user
            dismissMessage()
        } catch KnowledgeAccountError.unauthorized {
            guard self.credentials?.token == credentials.token else { return }
            self.credentials = nil
            user = nil
            do { try keychain.clear(); message = KnowledgeAccountError.unauthorized.localizedDescription }
            catch { show(error) }
        } catch is CancellationError { }
        catch { show(error) }
    }

    func selectFlow(_ flow: Flow) {
        guard !isBusy else { return }
        pendingPassword = nil
        self.flow = flow
        dismissMessage()
    }

    private func attempt(_ operation: @MainActor () async throws -> Void) async {
        guard !isBusy, Date() >= nextAttempt else { return }
        isBusy = true; dismissMessage()
        defer { isBusy = false }
        do { try await operation() }
        catch is CancellationError { }
        catch { show(error) }
    }

    func signUp(email: String, name: String, password: String) async {
        await attempt {
            let email = normalized(email)
            pendingPassword = nil
            try await client.signUp(email: email, name: name.trimmingCharacters(in: .whitespacesAndNewlines), password: password)
            await beginVerification(email: email, password: password)
        }
    }

    func signIn(email: String, password: String) async {
        await attempt {
            let email = normalized(email)
            do { try await authenticate(email: email, password: password) }
            catch KnowledgeAccountError.emailNotVerified { await beginVerification(email: email, password: password) }
        }
    }

    private func beginVerification(email: String, password: String) async {
        pendingPassword = (email, password)
        flow = .verifyEmail(email)
        await sendCode(email: email, reset: false)
    }

    func requestCode(email: String, reset: Bool) async {
        guard !isBusy else { return }
        isBusy = true; dismissMessage()
        defer { isBusy = false }
        if reset { pendingPassword = nil }
        await sendCode(email: normalized(email), reset: reset)
    }

    private func sendCode(email: String, reset: Bool) async {
        guard Date() >= nextCodeRequest(for: email) else { return }
        codeDeadlines = codeDeadlines.filter { $0.value > Date() }
        do {
            if reset { try await client.requestPasswordReset(email: email) }
            else { try await client.requestVerification(email: email) }
            codeDeadlines[email] = Date().addingTimeInterval(60)
            flow = reset ? .resetPassword(email) : .verifyEmail(email)
        } catch is CancellationError { }
        catch { show(error, requestingCodeFor: email) }
    }

    func verifyEmail(email: String, code: String) async {
        await attempt {
            try await client.verifyEmail(email: email, code: code)
            if let pending = pendingPassword, pending.email == email {
                pendingPassword = nil
                do {
                    try await authenticate(email: email, password: pending.password)
                } catch {
                    // Verification has consumed the code. Recover through password
                    // sign-in rather than asking the user to verify the same code again.
                    flow = .signIn
                    message = "Your email is verified. " + show(error)
                }
            } else {
                pendingPassword = nil
                flow = .signIn
                message = "Email verified. Sign in with your password to continue."
            }
        }
    }

    func resetPassword(email: String, code: String, password: String) async {
        await attempt {
            try await client.resetPassword(email: email, code: code, password: password)
            flow = .signIn
            message = "Password updated. Sign in with your new password. Previous sessions have been signed out."
        }
    }

    private func authenticate(email: String, password: String) async throws {
        let result = try await client.signIn(email: email, password: password)
        do { try keychain.save(result) }
        catch {
            try? await client.signOut(result)
            throw KnowledgeAccountError.storage
        }
        pendingPassword = nil
        credentials = result
        user = result.user
        flow = .signIn
    }

    func discardPendingPassword() { pendingPassword = nil }

    private func normalized(_ email: String) -> String {
        email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }

    func signOut() async {
        guard !isBusy else { return }
        isBusy = true; dismissMessage()
        defer { isBusy = false }
        pendingPassword = nil
        let previous = credentials
        do {
            try keychain.clear()
            needsKeychainRead = false; credentials = nil; user = nil; flow = .signIn
        } catch { show(error); return }
        if let previous {
            do { try await client.signOut(previous) }
            catch { message = "You’re signed out on this device. The server session could not be ended; it will expire automatically." }
        }
    }

    func dismissMessage() { message = nil; lastError = nil }

    @discardableResult private func show(_ error: any Error, requestingCodeFor email: String? = nil) -> String {
        if case let KnowledgeAccountError.rateLimited(seconds) = error {
            if let email { codeDeadlines[email] = Date().addingTimeInterval(Double(seconds)) }
            else { nextAttempt = Date().addingTimeInterval(Double(seconds)) }
        }
        let accountError = error as? KnowledgeAccountError ?? .connection
        lastError = accountError
        let detail = accountError.localizedDescription
        message = detail
        return detail
    }
}
