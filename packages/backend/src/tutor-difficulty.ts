import type { LearningObjective } from "@knowledge/contracts";
import type { Attempt } from "./tutor-progress.js";
import { reference } from "./tutor-proficiency.js";
import { localizedAssessment, type ReviewLanguage } from "./tutor-language.js";

// A working explanation must have a concrete alternative and a way to
// distinguish them. Silence, missing material and a request for help don't
// establish an obstacle. A note already required a targeted follow-up.
function possibleObstacle(item: Attempt) {
  if (!item.hasSample || !item.blocking) return false;
  return item.origin === "conversation" ? item.result === "revisit"
    : item.result === "partial" || item.result === "contradicted";
}

function success(item: Attempt) {
  return item.origin === "conversation" ? item.result === "understood" : item.result === "met";
}

// Derive this view from the same owner- and source-scoped active history as
// proficiency. A withdrawn judgment or corrected transcript drops out on
// the next read. New contrary evidence can reopen a previously solved step.
export function learningDifficulties(history: Attempt[], objective: LearningObjective, language?: ReviewLanguage) {
  const eligible = history.filter(a => a.objectiveID === objective.id && a.objectiveVersion === objective.version);
  const bySkill = Map.groupBy(eligible, a => a.criterionID);
  return objective.criteria.flatMap(({ id: criterionID }) => {
    const items = bySkill.get(criterionID) ?? [];
    const index = items.findIndex(possibleObstacle);
    if (index < 0) return [];
    const attempt = items[index]!;
    const reason = attempt.reason?.trim(), alternative = attempt.alternative?.trim();
    const kind = attempt.hypothesis?.kind ?? "uncertain";
    const check = (attempt.hypothesis?.check ?? attempt.nextStep ?? "").trim();
    // Older observations may have no proposed check. They remain visible
    // as observations without acquiring a new retrospective explanation.
    if (!reason || !alternative || reason === alternative || !check || kind === "slip") return [];
    if (kind === "transfer" && attempt.caseKind !== "transfer") return [];
    const subsequent = items.slice(0, index).filter(a => a.hasSample && success(a));
    // Applying a familiar method successfully is not by itself a
    // counterexample to a problem transferring it to a new setting.
    const relevant = subsequent.filter(a => kind !== "transfer" ||
      (a.caseKind === "transfer" && a.opportunityID !== attempt.opportunityID));
    const unaided = relevant.find(a => !a.assisted);
    const helped = relevant.find(a => a.assisted);
    const status = unaided ? "resolved" as const : helped ? "supported" as const : "investigate" as const;
    // Qualify a difficulty from original evidence first. A display fallback
    // cannot supply missing context or turn a weak observation into a gap.
    const display = language ? localizedAssessment(attempt, objective, language) : attempt;
    return [{
      criterionID, status, reason: display.reason, alternative: display.alternative, kind,
      check: display.hypothesis?.check || display.nextStep || check,
      support: helped?.support ?? attempt.support ?? [],
      observation: reference(attempt)!, counterexample: reference(unaided ?? helped),
    }];
  });
}

// Keep references and learner quotes out of cross-session teaching input.
// A single open question is enough to guide instruction. Offering a whole
// gap session still requires recurring blockers on distinct tasks.
export function difficultyGuidance(history: Attempt[], objective: LearningObjective) {
  return learningDifficulties(history, objective)
    .sort((a, b) => b.observation.observedAt.localeCompare(a.observation.observedAt))
    .flatMap(({ criterionID, status, reason, alternative, kind, check, support }) =>
      status === "resolved" ? [] : [{ criterionID, status, reason, alternative, kind, check, support }])
    .slice(0, 3);
}
