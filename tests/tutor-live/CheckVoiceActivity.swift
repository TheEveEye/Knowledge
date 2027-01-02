import Foundation

// Host-side test of the meter used by the in-call interruption button.
@main struct CheckVoiceActivity {
    static func main() {
        var meter = TutorVoiceActivity()
        var sample = TutorVoiceActivity.Sample(epoch: UUID(), stream: "inbound", energy: 2, duration: 10)

        func read(_ power: Double, after milliseconds: Int = 140) -> [CGFloat] {
            let seconds = Double(milliseconds) / 1000
            sample = .init(epoch: sample.epoch, stream: sample.stream,
                           energy: sample.energy + power * seconds, duration: sample.duration + seconds,
                           at: sample.at + .milliseconds(milliseconds))
            return meter.update(sample)
        }

        precondition(meter.update(sample).isEmpty) // cumulative energy alone proves nothing
        precondition(read(1e-7).isEmpty) // background noise
        let soft = read(0.001)
        precondition(soft.count == 6 && soft.allSatisfy { $0 > 0 && $0 < 1 })
        let loud = read(0.1)
        precondition(loud.last! > soft.last! && loud.last! <= 1)
        precondition(!read(0).isEmpty)
        precondition(read(0, after: 180).isEmpty) // release between turns
        precondition(!read(0.02).isEmpty)
        precondition(read(0.02, after: 1_000).isEmpty) // app suspension
        precondition(!read(0.02).isEmpty)
        precondition(meter.update(nil).isEmpty)
        precondition(read(0.02).isEmpty)
        precondition(!read(0.02).isEmpty)
        sample = .init(epoch: UUID(), stream: "inbound", energy: sample.energy + 1,
                       duration: sample.duration + 0.1, at: sample.at + .milliseconds(100))
        precondition(meter.update(sample).isEmpty)
        precondition(!read(0.02).isEmpty)
        sample = .init(epoch: sample.epoch, stream: "new", energy: sample.energy + 1,
                       duration: sample.duration + 0.1, at: sample.at + .milliseconds(100))
        precondition(meter.update(sample).isEmpty)
        print("PASS Tutor voice activity")
    }
}
