import Foundation

/// A short envelope of the remote audio received during this call. This
/// drives the speaking control only. It never advances or ends a lesson.
nonisolated struct TutorVoiceActivity {
    struct Sample: Sendable {
        let epoch: UUID
        let stream: String
        let energy: Double
        let duration: Double
        var at = ContinuousClock.now
    }

    private var previous: Sample?
    private var lastSound: ContinuousClock.Instant?
    private var levels: [CGFloat] = []

    /// Energy and duration are cumulative. A fresh receiver, a dropped
    /// report, or a stale interval cannot establish that Tutor is speaking.
    mutating func update(_ sample: Sample?) -> [CGFloat] {
        defer { previous = sample }
        guard let sample, let previous, sample.epoch == previous.epoch, sample.stream == previous.stream,
              sample.at - previous.at < .milliseconds(600),
              sample.duration >= previous.duration, sample.energy >= previous.energy,
              sample.energy.isFinite, sample.duration.isFinite else {
            lastSound = nil
            return []
        }
        let span = sample.duration - previous.duration
        // A cached RTC report is possible. Hold syllable gaps briefly,
        // but never leave a stale speaking indicator on a stalled call.
        let power = span > 0 && span < 0.6 ? (sample.energy - previous.energy) / span : 0
        let audible = power > 1e-5 // -50 dBFS
        let starting = lastSound == nil
        if audible { lastSound = sample.at }
        guard let lastSound, sample.at - lastSound < .milliseconds(300) else {
            self.lastSound = nil
            return []
        }
        let level = CGFloat(audible ? min(1, (10 * log10(power) + 52) / 42) : 0)
        if starting {
            levels = Array(repeating: level, count: 6)
        } else {
            levels.removeFirst()
            levels.append(level)
        }
        return levels
    }
}
