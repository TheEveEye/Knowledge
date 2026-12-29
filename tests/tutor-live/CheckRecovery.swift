// Host-only verification against the actual simulator screenshot. The app
// cannot satisfy these assertions with an event or its internal view state.
import Foundation
import Vision

guard CommandLine.arguments.count == 3, ["failed", "recovered", "followup"].contains(CommandLine.arguments[1]) else {
    fatalError("Use CheckRecovery failed|recovered screenshot.png")
}
let failure = CommandLine.arguments[1] == "failed"
let file = URL(fileURLWithPath: CommandLine.arguments[2])
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.recognitionLanguages = ["en-US"]
request.usesLanguageCorrection = true
try VNImageRequestHandler(url: file, options: [:]).perform([request])
let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string.lowercased() }
let visible = lines.joined(separator: " ").split(whereSeparator: { !$0.isLetter }).joined(separator: " ")
let notice = visible.contains("show the drawing") && visible.contains("your work is still here")
let button = visible.contains("draw current setup")
let followUp = CommandLine.arguments[1] == "followup"
guard visible.contains("finish"), !visible.contains("request was unclear"),
      failure ? (notice && button) : (!button && !visible.contains("show the drawing")) else {
    FileHandle.standardError.write(Data("Unexpected recovery screen in \(file.lastPathComponent)\n\(visible)\n".utf8))
    exit(1)
}
print(followUp ? "No spurious request warning" : failure ? "Visible failure and Draw current setup" : "Failure and retry cleared")
