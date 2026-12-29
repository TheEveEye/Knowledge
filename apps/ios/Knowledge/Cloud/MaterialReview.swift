import SwiftUI

/// Drafts contain the entire reading, including solutions. Use the same
/// disclosure boundary in the list, search, context picker and editor.
enum ReviewReading {
    nonisolated static let answerWarning = "The answer may be visible in the original."
    nonisolated static let protectedRoles = ["hint", "solution", "rubric", "work"]

    nonisolated static func hidden(_ part: CloudJSON) -> Bool {
        part.text("visibility") != "open" || protectedRoles.contains(part.text("role")) ||
            part.text("concern") == answerWarning ||
            ["solution", "response", "deleted"].contains(part.value("reading").text("role"))
    }

    nonisolated static func protectedTitle(_ item: CloudJSON) -> Bool {
        if item.value("startsMidSection").flag || protectedRoles.contains(item.text("role")) || item.text("issue") == answerWarning { return true }
        let parts = item.value("parts").array
        return parts.first.map(hidden) == true
    }

    static func transcription(_ part: CloudJSON) -> String {
        if part.value("reading").text("role") == "figure", part.text("text") == "[figure]" { return "" }
        return part.text("text")
    }

    static func title(_ item: CloudJSON) -> String {
        if item.value("startsMidSection").flag { return "Missing the start of this section" }
        if protectedTitle(item) {
            return protectedRoles.contains(item.text("role")) ? materialKind(item.text("role")) : "Marked material"
        }
        let title = item.text("title")
        return title == "[figure]" ? "Diagram" : title
    }

    static func missingContext(_ item: CloudJSON) -> Bool {
        item.value("missingContext").flag || !item.text("contextStatus").isEmpty
    }

    nonisolated static func contextLink(_ link: CloudJSON) -> Bool {
        ["uses", "continues"].contains(link.text("relation"))
    }

    nonisolated static func proposedSetup(_ link: CloudJSON) -> Bool {
        link.value("onlySegments").flag && link.text("origin") == "inferred"
    }

    static let setupWarning = "Review the shared information before using this section."

    static func concern(_ item: CloudJSON) -> String? {
        if item.value("startsMidSection").flag {
            return "This could continue a previous reading or answer. Include the page with its heading to study it."
        }
        guard let issue = item.value("issue").string, !issue.isEmpty else {
            return item.value("links").array.contains(where: proposedSetup) ? setupWarning : nil
        }
        if issue == answerWarning { return issue }
        if protectedTitle(item) || item.value("parts").array.contains(where: { hidden($0) && $0.text("concern") == issue }) {
            return "Check the hidden text against the original."
        }
        return issue
    }

    static func pageLabel(_ parts: [CloudJSON]) -> String {
        let pages = Set(parts.map { $0.value("page").int }.filter { $0 > 0 }).sorted()
        return pageLabel(pages)
    }

    static func pageLabel(_ pages: [Int]) -> String {
        guard let first = pages.first, let last = pages.last else { return "" }
        if first == last { return "Page \(first)" }
        if last - first == pages.count - 1 { return "Pages \(first)–\(last)" }
        return "Pages " + pages.map { String($0) }.joined(separator: ", ")
    }

    static func excerpt(_ parts: [CloudJSON], title: String) -> String {
        let visible = parts.filter { !hidden($0) }
        let figures = Set(visible.filter { $0.value("reading").text("role") == "figure" }.map { $0.text("segmentID") })
        let candidates = visible.filter { part in
            let reading = part.value("reading")
            return !part.value("label").flag && !figures.contains(reading.text("parentID"))
                && !["heading", "blank", "annotation", "step", "equation"].contains(reading.text("role"))
                && part.text("role") != "example"
        }
        // Prefer the actual task over a nearby section label or worked result.
        let task = candidates.first { ["question", "assignment"].contains($0.text("role")) }
        for part in (task.map { [$0] } ?? []) + candidates {
            let correction = part.text("correction")
            let text = correction.isEmpty ? transcription(part).trimmed : correction
            guard !text.isEmpty, !text.hasPrefix(title), !title.hasPrefix(text) else { continue }
            return text.count > 180 ? String(text.prefix(177)) + "…" : text
        }
        return ""
    }
}

struct MaterialReviewSection: View {
    let items: [CloudJSON]
    let query: String
    var choices: StudySectionChoices? = nil
    let select: (CloudJSON) -> Void
    @State private var includedOnly = false

    static func matches(_ item: CloudJSON, query: String) -> Bool {
        let term = query.trimmed
        if term.isEmpty { return true }
        if [ReviewReading.title(item), materialKind(item.text("role")), ReviewReading.concern(item) ?? ""]
            .contains(where: { $0.localizedStandardContains(term) }) { return true }
        guard !ReviewReading.protectedTitle(item) else { return false }
        if term.lowercased().hasPrefix("page "), let page = Int(term.dropFirst(5)), page > 0,
           item.value("parts").array.contains(where: { !ReviewReading.hidden($0) && $0.value("page").int == page }) { return true }
        if [item.text("author"), item.text("collection")].contains(where: { $0.localizedStandardContains(term) }) { return true }
        return item.value("parts").array.contains {
            !ReviewReading.hidden($0) && ($0.text("text").localizedStandardContains(term) || $0.text("correction").localizedStandardContains(term))
        }
    }

    private struct Row: Identifiable {
        let item: CloudJSON
        let missing: Bool
        let support: [CloudJSON]
        let concern: String?
        var id: String { item.cloudID }
        var needsReview: Bool { item.value("selected").flag && (missing || concern != nil && concern != ReviewReading.answerWarning) }

        init(_ item: CloudJSON, excluded: [String: CloudJSON]) {
            self.item = item
            var seen = Set<String>()
            let targets = item.value("links").array.compactMap { link -> CloudJSON? in
                let id = link.text("targetID")
                guard ReviewReading.contextLink(link), seen.insert(id).inserted else { return nil }
                return excluded[id]
            }
            missing = ReviewReading.missingContext(item) || !targets.isEmpty
            support = ReviewReading.protectedTitle(item) ? [] : targets.filter {
                !ReviewReading.protectedTitle($0) && $0.text("role") != "notice" && !$0.value("parts").array.isEmpty
            }
            if !missing || !item.value("selected").flag { concern = ReviewReading.concern(item) }
            else if support.isEmpty { concern = "A supporting section is missing. Open this item to check its links." }
            else { concern = "Supporting material excluded" }
        }
    }

    var body: some View {
        let excluded = Dictionary(items.filter { !$0.value("selected").flag }.map { ($0.cloudID, $0) },
                                  uniquingKeysWith: { first, _ in first })
        let searching = !query.trimmed.isEmpty
        // The count covers the whole draft, including choices outside the search.
        // Resolve missing links against the full exclusion set above in both views.
        let matches = items.filter { includedOnly ? $0.value("selected").flag : Self.matches($0, query: query) }
        let rows = matches.filter {
            // The overview already explains the opening fragment and offers earlier pages.
            choices == nil || (searching && !includedOnly) || !$0.value("startsMidSection").flag
        }.map { Row($0, excluded: excluded) }
        if let choices {
            StudySectionSummary(choices: choices, items: items, matches: matches, searching: searching, includedOnly: $includedOnly)
                .onChange(of: query) { includedOnly = false }
        }
        // A short selection already shows each missing link and action
        // in place. Reserve the summary for problems further down the list.
        if (!searching || includedOnly) && (choices == nil || rows.count > 3) {
            let flagged = rows.filter { $0.needsReview && (choices == nil || $0.missing) }
            if let first = flagged.first(where: \.missing) ?? flagged.first {
                Section {
                    issue(first)
                    if flagged.count > 1 {
                        DisclosureGroup("More to check (\(flagged.count - 1))") {
                            ForEach(flagged.filter { $0.id != first.id }) { row in issue(row) }
                        }
                    }
                } header: {
                    Text("Check before studying")
                } footer: {
                    Text("You can still save. Open an item to correct it or leave it out.")
                }
            }
        }
        if let choices {
            let study = rows.filter { StudySectionChoices.canChoose($0.item) }
            let other = rows.filter { !StudySectionChoices.canChoose($0.item) }
            if !study.isEmpty {
                Section(includedOnly ? "Included study sections" : "Study sections") {
                    ForEach(study) { row in
                        HStack(alignment: .top, spacing: 6) {
                            StudySectionToggle(choices: choices, item: row.item)
                            detail(row, selectable: true)
                        }
                    }
                }
            }
            if !other.isEmpty {
                Section(includedOnly ? "Other included material" : "Other material") {
                    ForEach(other) { row in detail(row) }
                }
            }
        } else if !rows.isEmpty {
            Section(query.trimmed.isEmpty ? "In source order" : "Materials") {
                ForEach(rows) { row in detail(row) }
            }
        }
    }

    @ViewBuilder private func detail(_ row: Row, selectable: Bool = false) -> some View {
        if row.item.value("startsMidSection").flag {
            MaterialReviewRow(item: row.item, concern: row.concern)
        } else {
            VStack(alignment: .leading, spacing: 4) {
                Button { select(row.item) } label: {
                    HStack {
                        MaterialReviewRow(item: row.item, concern: row.concern, showsSelection: !selectable)
                        if selectable {
                            Image(systemName: "chevron.forward").font(.footnote.weight(.semibold))
                                .foregroundStyle(.secondary).accessibilityHidden(true)
                        }
                    }
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityHint("Review or correct this item")
                if row.item.value("selected").flag { supportActions(row) }
            }
        }
    }

    @ViewBuilder private func supportActions(_ row: Row) -> some View {
        ForEach(row.support, id: \.cloudID) { target in
            let title = ReviewReading.title(target)
            if let choices, StudySectionChoices.canChoose(target) {
                Button {
                    choices.set(true, for: [target])
                } label: {
                    Label("Include “\(title)”", systemImage: "plus.circle")
                        .frame(minHeight: 44, alignment: .leading)
                }
                .buttonStyle(.borderless)
                .tint(.primary)
            } else {
                Button("Review “\(title)”") { select(target) }
                    .buttonStyle(.borderless)
                    .tint(.primary)
            }
        }
    }

    @ViewBuilder private func issue(_ row: Row) -> some View {
        Button { select(row.item) } label: {
            Label {
                VStack(alignment: .leading) {
                    let page = ReviewReading.pageLabel(row.item.value("parts").array)
                    Text([page, ReviewReading.title(row.item)].filter { !$0.isEmpty }.joined(separator: " · "))
                        .font(.subheadline.weight(.semibold)).lineLimit(2)
                    Text(row.concern ?? "").fixedSize(horizontal: false, vertical: true)
                }
                .foregroundStyle(.primary)
                .frame(maxWidth: .infinity, alignment: .leading)
            } icon: {
                Image(systemName: row.missing ? "link" : "exclamationmark.triangle")
            }
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityHint("Review and correct this item")
        supportActions(row)
    }
}

private struct MaterialReviewRow: View {
    let item: CloudJSON
    let concern: String?
    var showsSelection = true
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let parts = item.value("parts").array
        let title = ReviewReading.title(item)
        let hidden = ReviewReading.protectedTitle(item)
        let author = hidden ? "" : item.text("author")
        let collection = hidden ? "" : item.text("collection")
        let metadata = [ReviewReading.pageLabel(parts), hidden ? "" : materialKind(item.text("role")), author, collection]
            .filter { !$0.isEmpty && $0 != title }
        VStack(alignment: .leading) {
            if showsSelection && !item.value("selected").flag {
                Label("Excluded", systemImage: "minus.circle").font(.subheadline.weight(.medium))
            }
            if !metadata.isEmpty {
                Text(metadata.joined(separator: " · ")).font(.subheadline).foregroundStyle(.secondary)
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
            }
            Text(title).font(.headline).fixedSize(horizontal: false, vertical: true)
            let excerpt = hidden ? "" : ReviewReading.excerpt(parts, title: title)
            if !excerpt.isEmpty {
                Text(excerpt).font(.subheadline).lineLimit(typeSize.isAccessibilitySize ? nil : 3)
            } else if !hidden, parts.contains(where: { !ReviewReading.hidden($0) && $0.value("reading").text("role") == "figure" }) {
                Label("Includes a diagram", systemImage: "photo")
                    .font(.subheadline).foregroundStyle(.secondary)
            }
            if !hidden && parts.contains(where: { !ReviewReading.hidden($0) && !$0.text("correction").isEmpty }) {
                Label("Your correction", systemImage: "pencil").font(.footnote).foregroundStyle(.secondary)
            }
            if let concern {
                Label(concern, systemImage: concern == ReviewReading.answerWarning ? "eye.slash" : "exclamationmark.triangle")
                    .font(.subheadline).foregroundStyle(.primary).fixedSize(horizontal: false, vertical: true)
            } else if hidden || parts.contains(where: ReviewReading.hidden) {
                Label("Includes hidden text", systemImage: "eye.slash").font(.footnote).foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .contentShape(.rect)
    }
}
