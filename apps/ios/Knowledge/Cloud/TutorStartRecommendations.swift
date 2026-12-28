import SwiftUI

struct TutorStartRecommendation: Identifiable {
    let id: UUID
    let title: String
    let objectiveID: String
    let subtitle: String
    let accessibleGoal: String

    private init(title: String, objective: CloudLearningObjective, practice: TutorStartCatalog.Practice?) {
        id = objective.conceptID
        self.title = title
        objectiveID = objective.id
        let preview = Self.subtitle(for: objective.title, heading: title)
        if let practice {
            subtitle = "\(practice.label) · \(preview)"
            accessibleGoal = "\(practice.reason) \(objective.title)"
        } else {
            subtitle = preview
            accessibleGoal = objective.title
        }
    }

    /// The catalog checks the selected sources and ranks goals using Tutor
    /// history. Keep the first verified goal and its position for each
    /// concept with evidence, including delayed checks and repeat obstacles.
    static func choices(_ catalog: TutorStartCatalog, index: CloudConceptIndex, recall: CloudJSON) -> [Self] {
        let progress = recall.value("proficiencyByConcept")
        let lastWeek = Date.now.addingTimeInterval(-7 * 86_400)
        var seen = Set<UUID>()
        var choices: [Self] = []
        var discoverySlots: [Int] = []
        var unassessed: [Self] = []
        var reviews: [(item: Self, studied: Date)] = []
        var recent: [Self] = []
        for objective in catalog.objectives {
            guard let row = index.byID[objective.conceptID], seen.insert(row.id).inserted else { continue }
            let practice = catalog.practice(for: objective)
            let item = Self(title: row.concept.title, objective: objective, practice: practice)
            choices.append(item)
            guard practice == nil, catalog.state(for: objective)?.lastObservedAt == nil else { continue }
            discoverySlots.append(choices.count - 1)
            let record = progress.value(row.id.uuidString.lowercased())
            let studied = record.value("lastStudiedAt").string.flatMap(CloudDates.date)
            if let studied, studied < lastWeek {
                reviews.append((item, studied))
            } else if studied == nil && record.value("assessedTargets").int == 0 {
                unassessed.append(item)
            } else {
                recent.append(item)
            }
        }

        // Recall can vary the mix of new topics. It cannot displace a Tutor
        // recommendation, assign credit or turn a forgotten fact into a gap.
        reviews.sort { $0.studied < $1.studied }
        for (i, review) in reviews.enumerated() {
            unassessed.insert(review.item, at: min(i * 2, unassessed.count))
        }
        for (slot, item) in zip(discoverySlots, unassessed + recent) { choices[slot] = item }
        return Array(choices.prefix(8))
    }

    // Drop only whole repeated phrases. A matching word inside the objective
    // can belong to a longer phrase, such as “sleep” in “sleep deprivation”.
    private static func subtitle(for goal: String, heading: String) -> String {
        guard !heading.isEmpty else { return goal }
        if goal.hasPrefix("Classify ") {
            let action = goal.last == "." ? String(goal.dropLast()) : goal
            if let suffix = action.range(of: " as " + heading, options: [.anchored, .backwards, .caseInsensitive]) {
                return String(action[..<suffix.lowerBound])
            }
        }
        for separator in [": ", " — ", " – ", " - "] {
            if let prefix = goal.range(of: heading + separator, options: [.anchored, .caseInsensitive]),
               prefix.upperBound < goal.endIndex {
                return String(goal[prefix.upperBound...])
            }
        }
        return goal
    }
}

struct TutorStartRecommendations: View {
    let choices: [TutorStartRecommendation]
    let selected: UUID?
    let active: Bool
    let choose: (TutorStartRecommendation) -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    @Environment(\.accessibilitySwitchControlEnabled) private var switchControl
    @Environment(\.scenePhase) private var phase
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.layoutDirection) private var direction
    @Environment(\.horizontalSizeClass) private var widthClass
    @ScaledMetric(relativeTo: .body) private var columnWidth: CGFloat = 248
    @State private var visible = false

    private let edgeSpacing: CGFloat = 16
    private let itemSpacing: CGFloat = 12
    private var movable: Bool { choices.count > 1 && !reduceMotion && !voiceOver && !switchControl }
    private var advancing: Bool { active && visible && phase == .active }

    var body: some View {
        if TutorNotebook.enabled && widthClass == .regular {
            if typeSize.isAccessibilitySize {
                recommendationMenu
            } else {
                VStack(alignment: .leading, spacing: 0) {
                    heading
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: columnWidth), spacing: itemSpacing)],
                              spacing: itemSpacing) {
                        ForEach(choices) { choice in
                            recommendation(choice, inGrid: true)
                        }
                    }
                    .padding(.horizontal, edgeSpacing)
                }
            }
        } else {
            ViewThatFits(in: .vertical) {
                ViewThatFits(in: .horizontal) {
                    // A short row needs no repetition.
                    recommendations(scrolls: false)
                    recommendations(scrolls: true)
                }
                .fixedSize(horizontal: false, vertical: true)
                .contentMargins(.horizontal, edgeSpacing, for: .scrollContent)
                .scrollBounceBehavior(.basedOnSize, axes: .vertical)
                recommendationMenu
            }
        }
    }

    private var recommendationMenu: some View {
        Menu("Recommended") {
            ForEach(choices) { choice in
                Button { choose(choice) } label: {
                    Text(choice.title)
                    Text(choice.subtitle)
                }
            }
        }
        .frame(minHeight: 44)
    }

    private var heading: some View {
        Text("Recommended")
            .font(.headline)
            .foregroundStyle(.secondary)
            .accessibilityAddTraits(.isHeader)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .padding(.horizontal)
    }

    private func recommendations(scrolls: Bool) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            heading

            if !scrolls {
                topics.padding(.horizontal, edgeSpacing)
            } else if movable {
                TutorRecommendationTrack(active: advancing, row: topics.padding(.trailing, itemSpacing))
                    .id(choices.map(\.id))
                    // Movement is always leftward. Text inside each button
                    // retains the learner's preferred reading direction.
                    .environment(\.layoutDirection, .leftToRight)
            } else {
                ScrollView(.horizontal) { topics }
                    .scrollIndicators(.hidden)
                    .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
            }
        }
        .onAppear { visible = true }
        .onDisappear { visible = false }
        .onScrollVisibilityChange(threshold: 0.01) { visible = $0 }
    }

    private var topics: some View {
        HStack(spacing: itemSpacing) {
            ForEach(choices) { choice in
                recommendation(choice, inGrid: false)
            }
        }
        .fixedSize(horizontal: true, vertical: true)
    }

    private func recommendation(_ choice: TutorStartRecommendation, inGrid: Bool) -> some View {
        Button { choose(choice) } label: {
            VStack(alignment: .leading, spacing: 5) {
                HStack {
                    Text(choice.title).font(.headline).foregroundStyle(Color.primary)
                        .lineLimit(typeSize.isAccessibilitySize || inGrid ? 2 : 1)
                    if inGrid && selected == choice.id {
                        Spacer(minLength: 0)
                        Image(systemName: "checkmark")
                            .foregroundStyle(Color.accentColor)
                            .accessibilityHidden(true)
                    }
                }
                Text(choice.subtitle)
                    .font(.subheadline)
                    .foregroundStyle(Color.secondary)
                    .lineLimit(typeSize.isAccessibilitySize ? 4 : 2, reservesSpace: true)
            }
            .multilineTextAlignment(.leading)
            .frame(maxWidth: inGrid ? .infinity : 278, maxHeight: .infinity, alignment: .topLeading)
            .padding(.horizontal, 4)
            .padding(.vertical, 7)
        }
        .buttonStyle(.borderedProminent)
        .buttonBorderShape(.roundedRectangle(radius: 24))
        .tint(Color(uiColor: .secondarySystemGroupedBackground))
        .environment(\.layoutDirection, direction)
        .accessibilityLabel(choice.title)
        .accessibilityValue(choice.accessibleGoal)
        .accessibilityAddTraits(selected == choice.id ? .isSelected : [])
    }
}

/// Only the visible portion of a long horizontal scroll area needs buttons.
/// Keep the native drag and deceleration uninterrupted by shifting those
/// buttons in whole cycles as the viewport moves.
private struct TutorRecommendationTrack<Row: View>: View {
    let active: Bool
    let row: Row

    @State private var position = ScrollPosition(edge: .leading)
    @State private var cycle: CGFloat = 0
    @State private var window = 0
    @State private var interacting = false
    @State private var distance: CGFloat = 0
    @State private var started: ContinuousClock.Instant?

    private let speed: CGFloat = 22
    private let middle = 64
    private var running: Bool { active && !interacting && cycle > 0 }

    var body: some View {
        // A spare copy on either side covers a fast swipe while the next
        // geometry update arrives. The extra copy on the right covers drift.
        let strip = HStack(spacing: 0) {
            row
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width in
                    guard width.isFinite, width > 0, width != cycle else { return }
                    let now = ContinuousClock.now
                    distance = cycle > 0 ? displacement(at: now) * width / cycle : 0
                    started = running ? now : nil
                    cycle = width
                    window = middle
                    position.scrollTo(x: CGFloat(middle) * width)
                }
                .accessibilityHidden(true)
            row
            row.accessibilityHidden(true)
            row.accessibilityHidden(true)
            row.accessibilityHidden(true)
        }
        .fixedSize(horizontal: true, vertical: true)

        ScrollView(.horizontal) {
            TimelineView(.animation(paused: !running)) { _ in
                strip.offset(x: CGFloat(window - 1) * cycle - displacement(at: .now))
            }
            .frame(width: cycle > 0 ? CGFloat(middle * 2) * cycle : nil, alignment: .leading)
        }
        .scrollIndicators(.hidden)
        .scrollPosition($position)
        .onScrollGeometryChange(for: Int.self) { geometry in
            guard cycle > 0 else { return 0 }
            let x = geometry.contentOffset.x + geometry.contentInsets.leading
            guard x.isFinite else { return 0 }
            return Int((x / cycle).rounded(.down))
        } action: { _, index in
            if window != index { window = index }
        }
        .onScrollPhaseChange { _, next, context in
            if next == .tracking || next == .interacting {
                interacting = true
            } else if next == .idle && interacting {
                interacting = false
            } else {
                return
            }

            // Replenish the scroll area between gestures, even if a new
            // flick interrupts deceleration before the view becomes idle.
            guard next != .interacting, cycle > 0, abs(window - middle) >= middle / 2 else { return }
            let geometry = context.geometry
            let x = geometry.contentOffset.x + geometry.contentInsets.leading
            guard x.isFinite else { return }
            let fraction = x / cycle - floor(x / cycle)
            var transaction = Transaction()
            transaction.disablesAnimations = true
            withTransaction(transaction) {
                window = middle
                position.scrollTo(x: (CGFloat(middle) + fraction) * cycle)
            }
        }
        .onChange(of: running, initial: true) { _, play in
            let now = ContinuousClock.now
            distance = displacement(at: now)
            started = play ? now : nil
        }
        .onDisappear {
            distance = displacement(at: .now)
            started = nil
            interacting = false
        }
    }

    private func displacement(at now: ContinuousClock.Instant) -> CGFloat {
        guard cycle > 0 else { return 0 }
        let seconds = started.map { $0.duration(to: now) / .seconds(1) } ?? 0
        return (distance + speed * seconds).truncatingRemainder(dividingBy: cycle)
    }
}
