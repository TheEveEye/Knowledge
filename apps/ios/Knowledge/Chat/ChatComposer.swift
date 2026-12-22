import SwiftUI

/// Shared by subject chat, import chat and Tutor. The caller owns focus,
/// drafts and the meaning of the action beside the field.
struct ChatComposer<Action: View>: View {
    enum Mode { case collapsed, search, message }

    @Binding var text: String
    let focus: FocusState<Bool>.Binding
    let placeholder: String
    let inputLabel: String
    var mode: Mode = .message
    var lineCount = 5
    var inputEnabled = true
    @ViewBuilder let action: () -> Action

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Namespace private var glassNamespace
    @ScaledMetric(relativeTo: .body) private var searchControlSize: CGFloat = 44

    var body: some View {
        GlassEffectContainer(spacing: 0) {
            HStack(alignment: .center) {
                if mode != .collapsed {
                    field
                        .glassEffectID("composer", in: glassNamespace)
                        .glassEffectTransition(reduceMotion ? .identity : .matchedGeometry)
                } else {
                    Spacer(minLength: 0)
                }
                action()
                    .glassEffectID(mode == .collapsed ? "composer" : "action", in: glassNamespace)
                    .glassEffectTransition(reduceMotion ? .identity : .matchedGeometry)
            }
            // Both surfaces move with the keyboard in one coordinate space.
            .geometryGroup()
        }
    }

    private var field: some View {
        let search = mode == .search
        let showClear = search && !text.isEmpty
        return HStack(spacing: 10) {
            if search {
                Image(systemName: "magnifyingglass")
                    .foregroundStyle(.secondary)
                    .accessibilityHidden(true)
                    .transition(.opacity)
            }
            // Keep the field mounted when a subject search expands into chat.
            TextField(placeholder, text: $text, axis: search ? .horizontal : .vertical)
                .textFieldStyle(.plain)
                .font(.body)
                .lineLimit(1...(search ? 1 : lineCount))
                .focused(focus)
                .padding(.vertical, search ? 0 : 10)
                .accessibilityLabel(inputLabel)
                .disabled(!inputEnabled)
            if showClear {
                Button("Clear search", systemImage: "xmark.circle.fill") { text = "" }
                    .labelStyle(.iconOnly)
                    .foregroundStyle(.secondary)
                    .buttonStyle(.plain)
                    .frame(width: searchControlSize, height: searchControlSize)
                    .contentShape(Circle())
            }
        }
        .padding(.leading, 16)
        .padding(.trailing, showClear ? 0 : 16)
        .frame(maxWidth: .infinity, minHeight: search ? searchControlSize : 44)
        .glassEffect(.regular.interactive(), in: RoundedRectangle(cornerRadius: search ? searchControlSize / 2 : 22))
    }
}

struct ChatComposerButton: View {
    let title: String
    let symbol: String
    var busy = false
    var prominent = false
    let action: () -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Button(action: action) {
            ActionProgressLabel(title: title, systemImage: symbol, isBusy: busy, style: .toolbar)
                .labelStyle(.iconOnly)
                .controlSize(.small)
                .font(.title3.weight(.semibold))
                .contentTransition(reduceMotion ? .identity : .symbolEffect(.replace.offUp))
                .frame(width: 56, height: 56)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .glassEffect(.regular.tint(prominent ? Color.accentColor : nil).interactive(), in: Circle())
        .accessibilityLabel(title)
    }
}
