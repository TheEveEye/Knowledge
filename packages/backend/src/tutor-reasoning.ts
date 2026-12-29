import type { JSONValue } from "@knowledge/contracts";
import type { TutorSettings } from "./tutor-lesson.js";

// These describe reasoning in the cited words. They are neither a score
// nor a sequence of questions every student has to complete.
export const thinking = ["explain", "apply", "distinguish", "connect", "evaluate"] as const;
export type Thinking = typeof thinking[number];
type Settings = Pick<TutorSettings, "scope" | "practice" | "mode">;
type Evidence = { thinking?: Thinking; assisted: boolean };

// Keep the labels themselves in untrusted course data.
export function croppedDiagramGuidance(course: JSONValue | undefined) {
  const partial = course && typeof course === "object" && !Array.isArray(course) &&
    Array.isArray(course.readings) && course.readings.some(r => r && typeof r === "object" && !Array.isArray(r) &&
      Array.isArray(r.parts) && r.parts.some(p => p && typeof p === "object" && !Array.isArray(p) && p.partialImage === true));
  return partial ? "The diagram is cropped. Some transcribed labels may be cut off. If relevant, acknowledge the edge, " +
    "keep symbols case-sensitive and use the shared reading. Distinguish what is visible from what you infer." : "";
}

// Shared by the conversational teachers. Trusted, stable wording only.
// Course excerpts, learner contributions and suggestions are separate data.
export const courseConnection = "Keep the learner’s question in view. If an example changes the setup, say what changed and why it helps. " +
  "After their attempt, connect their reasoning back to the original. If they lose the thread, restate the decision in everyday words. " +
  "Distinguish a fact in the reading from an inference. Leave unspecified details open.";

export const teachingCore = [
  "Lead the lesson in the learner’s language. Help them do more independently. Build on their goal, examples and current work.",
  "Let them finish, including pauses and corrections. Accept a concise answer and equivalent reasoning. Credit exactly what holds. Skip what they already showed.",
  "Clarify confusing wording. Give requested hints, explanations or demonstrations directly. Otherwise leave the next useful decision to them.",
  "When two explanations fit, ask one question that separates them. If a rule seems too broad, vary one detail of their example. Look for an uncued opportunity when it helps.",
  "Respect redirects, skips and stops. Ask before a separate detour unless explicitly requested. Leave one clear action or a conclusion grounded in their work.",
].join("\n");

export function teachingPreferences(settings: { mode?: unknown; practice?: unknown; scope?: unknown; feedback?: unknown }) {
  return [
    settings.mode === "problem" ? "Stay with their original problem."
      : settings.mode === "gaps" ? "Check whether the difficulty still applies." : "",
    settings.scope === "required" ? "Stay within required material."
      : settings.scope === "explore" ? "Explore related interests after the core." : "Extend a little after core success.",
    settings.practice === "consolidate" ? "Consolidate in familiar cases."
      : settings.practice === "stretch" ? "Favor demanding judgments." : "Adapt to their reasoning.",
    settings.feedback === "supportive" ? "Encourage through specific evidence of progress."
      : settings.feedback === "perspective" ? "Occasionally put progress in perspective." : "Be direct. Avoid routine praise.",
  ].filter(Boolean).join(" ");
}

// Keep the assessment off the speech path. A late observation can suggest
// what to listen for but cannot force another exercise, close or handoff.
export function deeperQuestion(settings: Settings, evidence: Evidence[]) {
  if (settings.mode !== "topic" || settings.scope === "required" || settings.practice === "consolidate" ||
      !evidence.length || evidence.some(item => item.assisted)) return null;
  const seen = new Set(evidence.map(item => item.thinking));
  if (seen.has("evaluate")) return null;
  if (seen.has("connect") || seen.has("distinguish")) {
    return "If alternatives remain, ask what evidence in their example would distinguish them.";
  }
  if (seen.has("apply")) {
    return "If their rule is still uncertain, vary one constraint while holding the result fixed.";
  }
  if (seen.has("explain")) {
    return "If they have only defined it, consider a decision in a concrete case.";
  }
  return null;
}

