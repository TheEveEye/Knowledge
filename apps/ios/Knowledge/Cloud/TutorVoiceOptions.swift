import Foundation

nonisolated struct TutorVoiceOptions: Equatable, Sendable {
    enum Tone: String, CaseIterable {
        case calm, natural, warm, enthusiastic
    }

    enum Speed: String, CaseIterable {
        case slower, normal, faster
    }

    enum Timing: String, CaseIterable {
        case low, medium, high

        var title: String {
            switch self {
            case .low: "Give me time"
            case .medium: "Balanced"
            case .high: "Respond quickly"
            }
        }
    }

    struct Group: Sendable {
        let name: String
        let voices: [String]

        init(_ name: String, _ voices: String...) {
            self.name = name
            self.voices = voices
        }
    }

    static let groups: [Group] = [
        Group("Standard", "Marin", "Cedar", "Alloy", "Ash", "Ballad", "Coral", "Echo", "Sage", "Shimmer", "Verse"),
        Group("British English", "Halo", "Vesper"),
        Group("North American English", "Gleam", "Meridian"),
        Group("Australian English", "Pearl", "Quartz", "Ripple"),
        Group("Irish English", "Stone", "Willow"),
        Group("Indian English", "Aabha"),
        Group("Filipino English", "Beacon"),
        Group("Southern US English", "Cinder", "Delta"),
        Group("Arabic · Egypt", "Nader", "Yomna"),
        Group("French", "Brise", "Sillage"),
        Group("German", "Flitz", "Juni", "Nuri"),
        Group("Hindi", "Nira"),
        Group("Japanese", "Harema", "Shida"),
        Group("Korean", "Noeul", "Sandeul"),
        Group("Mandarin Chinese", "Bailin", "Tanyang"),
        Group("Portuguese · Brazil", "Bossa", "Tempo"),
        Group("Spanish · Argentina", "Calandria", "Compás", "Hornero"),
        Group("Spanish · Mexico", "Destello", "Luciérnaga"),
        Group("Spanish · Spain", "Lino", "Senda"),
        Group("Turkish", "Orkun", "Yaz")
    ]

    private static func identifier(_ name: String) -> String {
        name.lowercased().folding(options: .diacriticInsensitive, locale: Locale(identifier: "en_US_POSIX"))
    }

    var voice: String
    var tone: Tone
    var speed: Speed
    var timing: Timing

    var sampleURL: URL? {
        Bundle.main.url(forResource: "tutor-\(Self.identifier(voice))", withExtension: "m4a")
    }

    init(preferences: CloudJSON = .null) {
        let saved = preferences.value("values").value("tutorVoice")
        voice = Self.groups.lazy.flatMap(\.voices).first { Self.identifier($0) == saved.text("voice") } ?? "Marin"
        tone = Tone(rawValue: saved.text("tone")) ?? .natural
        speed = Speed(rawValue: saved.text("speed")) ?? .normal
        timing = Timing(rawValue: saved.text("timing")) ?? .medium
    }

    var json: CloudJSON {
        .object(["voice": .string(Self.identifier(voice)), "tone": .string(tone.rawValue),
                 "speed": .string(speed.rawValue), "timing": .string(timing.rawValue)])
    }

    var summary: String { "\(voice) · \(tone.rawValue.capitalized)" }
}
