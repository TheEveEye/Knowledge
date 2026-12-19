/// Verification policy used when displaying independently confirmed extra credit.
nonisolated enum RecallAssessmentPolicy {
    // Both formats persist the same independently verified evidence.
    static let verifiedVersions: Set<String> = ["recall-evidence-v21", "recall-evidence-v22"]
}
