import SwiftUI

struct ChatOverlay: View {
    let session: CloudChatSession
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorScheme) private var colorScheme
    @Binding var isExpanded: Bool
    let searchText: Binding<String>?
    @State private var message = ""
    @FocusState private var isFocused: Bool

    private var hasMessage: Bool { !message.trimmed.isEmpty }
    private var isSearchFocused: Bool { !isExpanded && searchText != nil && isFocused }

    var body: some View {
        GeometryReader { _ in
            ZStack(alignment: .bottom) {
                if isExpanded {
                    Button {
                        handleBackgroundTap()
                    } label: {
                        Color.black.opacity(reduceTransparency ? 1 : (colorScheme == .dark ? 0.24 : 0.16))
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    // Keep the scrim full-screen as the keyboard appears or dismisses.
                    // Only this layer ignores the keyboard; the composer still avoids it.
                    .ignoresSafeArea(.all)
                    .accessibilityLabel(isFocused ? "Dismiss keyboard" : "Close chat")
                    .transition(.opacity)
                }

                VStack(spacing: 12) {
                    if isExpanded, !session.messages.isEmpty {
                        ChatConversation(
                            session: session,
                            onBackgroundTap: handleBackgroundTap,
                            onMessageTap: { isFocused = false }
                        )
                            .frame(maxHeight: .infinity)
                            .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
                    } else if isExpanded, let introduction = session.presentation.introduction {
                        ChatWelcomeView(introduction: introduction)
                            .frame(maxHeight: .infinity)
                            .opacity(isFocused || hasMessage ? 0 : 1)
                            .accessibilityHidden(isFocused || hasMessage)
                            .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: isFocused || hasMessage)
                            .onTapGesture(perform: handleBackgroundTap)
                    } else {
                        Spacer(minLength: 0)
                    }
                    composer.padding(.horizontal)
                }
                .padding(.vertical, 6)
            }
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            if isExpanded {
                ChatToolbar(close: closeChat).transition(.opacity)
            }
        }
        .accessibilityAction(.escape) { closeChat() }
        .onChange(of: isExpanded) {
            if !isExpanded { isFocused = false; session.endVoice() }
        }
        .onAppear { session.resumeQueued() }
        .onDisappear { isFocused = false; session.endVoice() }
    }

    private var composer: some View {
        ChatComposer(
            text: isExpanded ? $message : (searchText ?? $message),
            focus: $isFocused,
            placeholder: isExpanded ? session.presentation.placeholder : "Find a concept or alias",
            inputLabel: isExpanded ? session.presentation.inputLabel : "Find a concept or alias",
            mode: isExpanded ? .message : (searchText == nil ? .collapsed : .search)
        ) {
            ChatComposerButton(
                title: actionLabel,
                symbol: actionSymbol,
                busy: isExpanded && !hasMessage && session.voiceConnecting,
                prominent: isExpanded && hasMessage && !session.isResponding,
                action: performAction
            )
            .accessibilityHint(actionHint)
            .animation(reduceMotion ? nil : .snappy(duration: 0.2), value: isSearchFocused)
            .animation(reduceMotion ? nil : .snappy(duration: 0.2), value: hasMessage)
            .animation(reduceMotion ? nil : .snappy(duration: 0.2), value: session.isResponding)
        }
    }

    private var actionSymbol: String {
        if isSearchFocused { return "keyboard.chevron.compact.down" }
        guard isExpanded else { return "bubble.left" }
        if session.isResponding { return "stop.fill" }
        if hasMessage { return "arrow.up" }
        return session.supportsVoice ? (session.voiceActive ? "stop.fill" : "waveform") : "xmark"
    }

    private var actionLabel: String {
        if isSearchFocused { return "Dismiss keyboard" }
        guard isExpanded else { return session.presentation.title }
        if session.isResponding { return "Stop response" }
        if hasMessage { return "Send message" }
        if session.voiceConnecting { return "Cancel voice connection" }
        return session.supportsVoice ? (session.voiceActive ? "End voice conversation" : "Start voice conversation") : "Close chat"
    }

    private var actionHint: String {
        if isSearchFocused { return "Keeps the current search" }
        guard isExpanded else { return "Expands the instruction field. Tap the field to type." }
        if session.isResponding { return "Stops the current reply and keeps any text you are drafting" }
        return hasMessage ? session.presentation.sendHint : (session.supportsVoice ? "Starts or ends a voice conversation about this subject" : "Collapses the instruction field")
    }

    private func performAction() {
        if isSearchFocused {
            isFocused = false
        } else if !isExpanded {
            // Dismiss search focus before the same field becomes the chat input.
            // Opening chat leaves the keyboard hidden until the field is tapped.
            isFocused = false
            setExpanded(true)
        } else if session.isResponding {
            session.stop()
        } else if !hasMessage {
            if session.supportsVoice {
                isFocused = false
                if session.voiceActive { session.endVoice() } else { session.startVoice() }
            } else { closeChat() }
        } else {
            withAnimation(reduceMotion ? nil : .spring(duration: 0.35, bounce: 0.04)) {
                if session.send(message) {
                    isFocused = false
                    message = ""
                }
            }
        }
    }

    private func closeChat() {
        isFocused = false
        setExpanded(false)
    }

    private func handleBackgroundTap() {
        if isFocused {
            isFocused = false
        } else {
            closeChat()
        }
    }

    private func setExpanded(_ expanded: Bool) {
        // A light opening spring and quicker, bounce-free close remain interruptible.
        let animation: Animation? = reduceMotion ? nil : .spring(
            duration: expanded ? 0.44 : 0.3,
            bounce: expanded ? 0.08 : 0
        )
        withAnimation(animation) { isExpanded = expanded }
    }
}

private struct ChatWelcomeView: View {
    let introduction: ChatPresentation.Introduction

    var body: some View {
        ScrollView {
            VStack(spacing: 10) {
                Text(introduction.title)
                    .font(.title2.weight(.semibold))
                Text(introduction.detail)
                    .font(.callout)
                    .foregroundStyle(.secondary)
            }
            .multilineTextAlignment(.center)
            .frame(maxWidth: 320)
            .padding(.horizontal, 28)
            .padding(.vertical, 24)
            .frame(maxWidth: .infinity)
        }
        .defaultScrollAnchor(.center)
        .scrollBounceBehavior(.basedOnSize)
    }
}

private struct ChatConversation: View {
    let session: CloudChatSession
    let onBackgroundTap: () -> Void
    let onMessageTap: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var confirmNewChat = false

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                GlassEffectContainer(spacing: 0) {
                    messagesContent
                }
                .padding(.horizontal)
                .padding(.vertical)
            }
            .defaultScrollAnchor(.bottom)
            .scrollBounceBehavior(.basedOnSize)
            .contentShape(Rectangle())
            .onTapGesture(perform: onBackgroundTap)
            .onChange(of: session.messages.count) {
                withAnimation(reduceMotion ? nil : .smooth(duration: 0.25)) {
                    proxy.scrollTo("reply", anchor: .bottom)
                }
            }
            .onChange(of: session.messages.last?.text) {
                withAnimation(reduceMotion ? nil : .smooth(duration: 0.18)) {
                    proxy.scrollTo("reply", anchor: .bottom)
                }
            }
            .confirmationDialog("Clear this conversation and start a new chat?", isPresented: $confirmNewChat, titleVisibility: .visible) {
                Button("Start a new chat", role: .destructive) {
                    if session.canStartNewChat { session.close() }
                }
            }
        }
    }

    private var messagesContent: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(session.messages.filter { !$0.text.isEmpty }) { message in
                HStack(alignment: .bottom) {
                    if message.role == .user { Spacer(minLength: 44) }
                    messageBubble(message)
                    if let id = message.undoID {
                        Button("Undo", systemImage: "arrow.uturn.backward") { session.undo(id) }
                            .labelStyle(.iconOnly)
                            .buttonStyle(.glass)
                            .buttonBorderShape(.circle)
                            .buttonSizing(.flexible)
                            .frame(width: 44, height: 44)
                            .disabled(!session.canUndo(id))
                    }
                    if message.role != .user { Spacer(minLength: message.undoID == nil ? 44 : 0) }
                }
                .transition(reduceMotion ? .identity : .asymmetric(
                    insertion: .offset(y: 8).combined(with: .opacity),
                    removal: .opacity
                ))
            }
            if session.isResponding {
                HStack {
                    ChatTypingIndicator()
                        .padding(.horizontal, 16)
                        .padding(.vertical, 14)
                        .glassEffect(.regular, in: Capsule())
                    Text(session.activity).font(.caption).foregroundStyle(.secondary)
                    Spacer(minLength: 0)
                }
                .transition(reduceMotion ? .identity : .opacity)
            }
            Color.clear.frame(height: 1).id("reply").accessibilityHidden(true)
        }
        // A streamed reply starts empty, so message count alone misses its insertion.
        .animation(reduceMotion ? nil : .smooth(duration: 0.24),
                   value: session.messages.filter { !$0.text.isEmpty }.map(\.id))
        .animation(reduceMotion ? nil : .smooth(duration: 0.2), value: session.isResponding)
    }

    private func messageBubble(_ message: ChatMessage) -> some View {
        return VStack(alignment: .leading, spacing: 8) {
            messageContent(message)
                .font(.body)
                .contentTransition(reduceMotion ? .identity : .interpolate)
                .animation(reduceMotion ? nil : .easeOut(duration: 0.16), value: message.text)
                .textSelection(.enabled)
            if message.contextLimitReached {
                Button("Start a new chat", systemImage: "square.and.pencil") { confirmNewChat = true }
                    .buttonStyle(.borderless)
                    .disabled(!session.canStartNewChat)
            } else if let id = message.retryID {
                Button("Try again", systemImage: "arrow.clockwise") { session.retry(id) }
                    .buttonStyle(.borderless)
                    .frame(minHeight: 44)
            }
            if message.usageLimitReached {
                Link("Manage ChatGPT usage", destination: ChatGPTAccountLinks.usage)
                    .frame(minHeight: 44)
            }
            if session.isQueued(message.id) {
                Button("Cancel request", systemImage: "xmark") { session.cancelQueued(message.id) }
                    .buttonStyle(.borderless)
                    .frame(minHeight: 44)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .glassEffect(.regular, in: RoundedRectangle(cornerRadius: 20))
        // Consume message taps so only the surrounding space closes the chat.
        // Buttons, links, and text selection keep their own interactions.
        .onTapGesture(perform: onMessageTap)
    }

    @ViewBuilder private func messageContent(_ message: ChatMessage) -> some View {
        if message.role == .assistant {
            ChatMathText(source: message.text)
        } else {
            Text(message.text)
                .accessibilityLabel(message.role == .user ? "You: \(message.text)" : message.text)
        }
    }
}

private struct ChatTypingIndicator: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Group {
            if reduceMotion {
                dots(activeIndex: nil)
            } else {
                PhaseAnimator([0, 1, 2, 3]) { phase in
                    dots(activeIndex: phase)
                } animation: { phase in
                    .easeInOut(duration: phase == 3 ? 0.45 : 0.25)
                }
            }
        }
        .accessibilityHidden(true)
    }

    private func dots(activeIndex: Int?) -> some View {
        HStack(spacing: 6) {
            ForEach(0..<3) { index in
                Circle()
                    .fill(.secondary)
                    .frame(width: 7, height: 7)
                    .opacity(activeIndex == nil || activeIndex == index ? 1 : 0.3)
            }
        }
    }
}

/// Compact chat chrome shared by subject and import conversations.
private struct ChatToolbar: View {
    let close: () -> Void

    var body: some View {
        HStack {
            Color.clear.frame(width: 44, height: 44).accessibilityHidden(true)
            Text("New chat")
                .font(.headline)
                .lineLimit(1)
                .frame(maxWidth: .infinity)
                .accessibilityAddTraits(.isHeader)
            Button(action: close) {
                Image(systemName: "xmark")
                    .font(.body.weight(.semibold))
                    .frame(width: 44, height: 44)
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .glassEffect(.regular.interactive(), in: Circle())
            .accessibilityLabel("Close chat")
        }
        .padding(.horizontal, 16)
    }
}
