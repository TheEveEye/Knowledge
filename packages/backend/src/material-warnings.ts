// Fixed, actionable cautions can reach Tutor. A reviewer’s free-form
// note or an uncertain transcription must never become an instruction.
export const cautionTypes = ["uncertain", "conflict", "incomplete", "calculation", "definition", "condition"] as const;
export const solutionWarning = "Check the supplied solution before relying on it.";
export const materialWarnings: Record<typeof cautionTypes[number], string> = {
  uncertain: "Check the highlighted wording or notation against the original.",
  conflict: "This detail may contradict another part of the source. Compare the two before relying on it.",
  incomplete: "The reading may be missing information. Check the original or add the supporting material.",
  calculation: "Check this calculation. A step, sign or unit may be wrong in the original.",
  definition: "Check this definition. The source may have simplified or misstated it.",
  condition: "Check when this rule applies. A condition or exception may be missing.",
};
