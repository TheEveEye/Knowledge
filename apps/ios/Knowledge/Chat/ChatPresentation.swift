import Foundation

nonisolated struct ChatMessage: Identifiable {
    enum Role: Equatable { case user, assistant, action, status }
    let id: UUID
    let role: Role
    var text: String
    var undoID: UUID? = nil
    var retryID: UUID? = nil
    var requestText: String? = nil
    var isComplete = false
    var usageLimitReached = false
    var contextLimitReached = false
}

nonisolated struct ChatPresentation {
    struct Introduction {
        let title: String
        let detail: String
    }

    let title: String
    let placeholder: String
    let inputLabel: String
    let sendHint: String
    var introduction: Introduction? = nil
}
