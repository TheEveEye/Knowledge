import SwiftUI

struct StatisticCard: View {
    let title: String
    let value: Int
    var detail: String? = nil
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(alignment: .leading, spacing: detail == nil ? 4 : 8) {
            if detail != nil { caption }
            Text(value, format: .number)
                .font(detail == nil ? .largeTitle.bold() : .title.weight(.semibold))
                .monospacedDigit()
                .contentTransition(reduceMotion ? .identity : .numericText(value: Double(value)))
                .animation(reduceMotion ? nil : .smooth(duration: 0.6), value: value)
            if let detail {
                Text(detail).font(.caption).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                caption
            }
        }
        .frame(maxWidth: .infinity, minHeight: detail == nil ? nil : 104,
               maxHeight: .infinity, alignment: .topLeading)
        .padding(16)
        .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 20))
        .accessibilityElement(children: .combine)
    }

    private var caption: some View {
        Text(title).font(.subheadline).foregroundStyle(.secondary)
    }
}
