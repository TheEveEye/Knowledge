import type { LearningObjective } from "@knowledge/contracts";
import { hash } from "./core.js";
import type { PracticeState } from "./practice-design.js";
import { exactMatches, taskKey, type Solution } from "./practice-workspace.js";
import type { Attempt } from "./tutor-progress.js";

// A hint is attributed only after delivery. A correct, unchanged exact
// response recorded before help is still the learner's own work.
export function helpedFields(state: PracticeState, solution: Solution) {
  const { workspace, draft, hints } = state;
  const matches = exactMatches(workspace, solution, draft);
  return workspace.fields.flatMap((_, i) => {
    const first = hints.find(h => h.helped.includes(i));
    if (!first || (matches[i] && hash(first.draft[i]) === hash(draft[i]))) return [];
    return [i];
  });
}

export function evidenceFor(id: string, goal: LearningObjective, state: PracticeState, solution: Solution) {
  const evidence: Attempt[] = [];
  const opportunityID = "practice/" + taskKey(state.workspace);
  const fields = Map.groupBy(solution.rules.map((r, i) => ({ index: i, criterion: r.criterion })), r => r.criterion);
  for (const [criterion, group] of fields) {
    const skill = goal.criteria[criterion]!;
    let best: Attempt | undefined;
    for (const [i, response] of state.responses.entries()) {
      // A reconsideration replaces the judgment, never the submitted work.
      const check = response.checks.at(-1)!;
      const findings = group.map(f => check.findings[f.index]!);
      const issue = findings.find(f => f.result === "unclear") ?? findings.find(f => f.result !== "met");
      const hinted = group.some(f => response.helped.includes(f.index));
      const assisted = hinted || i > 0;
      const result = issue?.result ?? (solution.fullCriteria.includes(criterion) ? "met" : "developing");
      const reason = (issue ?? findings[0]!).reason;
      const item: Attempt = {
        sessionID: id, episodeID: id, opportunityID, version: response.version,
        objectiveID: goal.id, objectiveVersion: goal.version, criterionID: skill.id,
        origin: "practice", observedAt: response.submittedAt ?? response.assessedAt, caseKind: solution.caseKind,
        hasSample: true, assisted, support: [...(hinted ? ["hint"] : []), ...(i ? ["comparison"] : [])],
        blocking: result === "contradicted" || result === "partial", result,
        reason, evidence: "", alternative: "",
        ...(result === "developing" && { part: { covered: reason, open: skill.meaning } }),
      };
      if (!best || (best.result !== "met" && result !== "unclear")) best = item;
    }
    if (best) evidence.push(best);
  }
  return evidence;
}

export function comparePractice(current: Attempt[], earlier: Attempt[]) {
  for (const item of current) {
    if (item.assisted || item.result !== "met") continue;
    const before = earlier.find(a => a.criterionID === item.criterionID && a.objectiveID === item.objectiveID &&
      a.objectiveVersion === item.objectiveVersion && a.opportunityID !== item.opportunityID && a.hasSample &&
      a.sessionID !== item.sessionID && a.result !== "unclear" && Date.parse(a.observedAt) < Date.parse(item.observedAt));
    if (!before) continue;
    const details = { id: before.sessionID, origin: before.origin, criterionID: item.criterionID };
    if (before.assisted && (before.result === "met" || before.result === "understood")) {
      return { ...details, text: "Last time you used help on this step. This time you did it on your own." };
    }
    if (before.result === "partial" || before.result === "contradicted" || before.result === "revisit") {
      return { ...details, text: "This step needed another look last time. You got it on a different example." };
    }
    if (before.result === "met" && Date.parse(item.observedAt) - Date.parse(before.observedAt) >= 86_400_000) {
      return { ...details, text: "You used this skill independently again after a break." };
    }
  }
  return undefined;
}
