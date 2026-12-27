import { z } from "zod";
import type { TutorActivityUI } from "@knowledge/contracts";
import { DomainError } from "./core.js";
import { describeDraft, draftSchema, validateDraft, validateWorkspace, workspaceSchema } from "./practice-workspace.js";

// Model-authored data, never a program. Only the learner can supply state.
// Check the small bounds here even for already prepared curriculum content.
export const activityUI = z.strictObject({
  pieces: z.array(z.strictObject({ label: z.string().min(1).max(40), count: z.number().int().min(1).max(24) })).max(12),
  groups: z.array(z.strictObject({ label: z.string().min(1).max(40), capacity: z.number().int().min(1).max(24) })).max(8),
  layout: z.enum(["cluster", "sequence", "list"]),
  links: z.enum(["none", "directed", "undirected"]),
  fields: z.array(z.strictObject({ label: z.string().min(1).max(40), kind: z.enum(["choice", "number", "text"]),
    options: z.array(z.string().min(1).max(40)).max(6), min: z.number().int().min(-999).max(999),
    max: z.number().int().min(-999).max(999) })).max(4),
});

export const activityInstructions = [
  "Use activity for one visible decision. Choose only the controls it needs. Keep labels plain, distinct and answer-neutral. Never encode the answer in defaults, ordering or capacities.",
  "Start empty. Allow room for all copies (24 total). State what a group represents. Use cluster for short symbols (≤8 characters), sequence for ordered steps, list for sorting.",
  "Set links=none for grouping alone. Connect only within a group and state what a required link means. Positions imply no links. No free positioning, simulation, grading or gesture directions.",
  "Fields use choice with 2–6 options, number with integer min < max, or short text. Unused options=[], min=max=0. For fields alone use pieces=[], groups=[], layout=list, links=none.",
].join("\n");

const pieceID = z.number().int().min(0).max(23);
export const activityState = z.strictObject({
  answers: draftSchema.optional(),
  groups: z.array(z.array(pieceID).max(24)).max(8),
  links: z.array(z.strictObject({ from: pieceID, to: pieceID })).max(32),
  fields: z.array(z.string().max(120).refine(s => s.isWellFormed() && !s.includes("\0"))).max(4),
});
type State = z.output<typeof activityState>;

const labelsOK = (labels: string[], limit = 40) => labels.every(s =>
  !!s.trim() && s.trim() === s && s.length <= limit && s.isWellFormed() &&
  !/[\p{Cc}\p{Cf}<>]|(?:\w+:\/\/|www\.|javascript:|data:)/iu.test(s)) &&
  new Set(labels.map(s => s.normalize("NFC"))).size === labels.length;

export function validateActivity(ui: TutorActivityUI) {
  const { pieces, groups, layout, links, fields } = ui;
  if (ui.workspace) {
    try {
      if (pieces.length || groups.length || fields.length || layout !== "list" || links !== "none") throw new Error();
      validateWorkspace(workspaceSchema.parse(ui.workspace));
      return;
    } catch (error) {
      throw new DomainError("INVALID_TUTOR_BOARD", error instanceof DomainError ? error.message :
        "Use only the requested workspace controls.");
    }
  }
  const count = pieces.reduce((n, p) => n + p.count, 0);
  if (!activityUI.safeParse(ui).success || count > 24 || pieces.some(p => p.count < 1) ||
      !labelsOK(pieces.map(p => p.label), layout === "cluster" ? 8 : 40) ||
      !labelsOK(groups.map(g => g.label)) || groups.some(g => g.capacity < 1 || g.capacity > 24) ||
      (!!pieces.length !== !!groups.length) || (!pieces.length && (!fields.length || layout !== "list")) ||
      groups.reduce((n, g) => n + g.capacity, 0) < count ||
      (links !== "none" && (count < 2 || !groups.some(g => g.capacity >= 2)))) {
    throw new DomainError("INVALID_TUTOR_BOARD", "Use distinct short labels, editable controls and enough space for every piece.");
  }
  if (!labelsOK(fields.map(f => f.label)) || fields.some(f =>
    (f.kind === "choice" ? f.options.length < 2 || !labelsOK(f.options) : f.options.length > 0) ||
    (f.kind === "number" ? f.min < -999 || f.max > 999 || f.min >= f.max : f.min !== 0 || f.max !== 0))) {
    throw new DomainError("INVALID_TUTOR_BOARD", "Use distinct field labels, sensible integer bounds, and options only on choice controls.");
  }
}

export function emptyActivity(ui: TutorActivityUI): State {
  return { groups: ui.groups.map(() => []), links: [], fields: ui.fields.map(() => ""),
    ...(ui.workspace && { answers: ui.workspace.fields.map(() => []) }) };
}
const inventory = (ui: TutorActivityUI) => ui.pieces.flatMap(p => Array<string>(p.count).fill(p.label));
const supportsGroupCheck = (ui: TutorActivityUI) => ui.layout === "cluster" && !ui.fields.length && !!ui.groups.length;

function groupCounts(ui: TutorActivityUI, members: string[]) {
  return ui.pieces.flatMap(({ label }) => {
    const count = members.filter(v => v === label).length;
    return count ? [label + " × " + count] : [];
  }).join(", ");
}

// Describe the scope of the task without passing the private solution to
// the tutor. Older grouping boards and some current ones allow annotations.
export function activityRequirements(ui: TutorActivityUI, checksGrouping = false): string {
  if (ui.workspace) return "Check the actual answers against the visible task and data. A choice, excerpt or value alone cannot demonstrate the reasoning behind it. Accept supported alternatives.";
  if (!ui.groups.length) return "Check only the requested field responses.";
  if (checksGrouping && supportsGroupCheck(ui)) {
    return "Check group counts and composition only. Slot, copy, order, position and links are immaterial.";
  }
  return [
    "Check only what the task asks for.",
    ui.layout === "sequence" ? "Use the requested sequence." : "Positions within a group do not imply order or connections.",
    ui.links === "none" ? "Link controls are unavailable." : "Require links only when the task explicitly asks for them.",
  ].join(" ");
}

// Only verified, server-derived inventories have an exact check. The
// renderer and model receive neither the key nor a privileged UI action.
// Match multisets of multisets. Slot, insertion order and all links are immaterial.
export type GroupCheck = { criterionID: string; groups: string[][]; whole: boolean };
export function matchGroups(ui: TutorActivityUI | undefined, state: State | undefined, check?: GroupCheck) {
  if (!ui || !state || !check || !supportsGroupCheck(ui) || !check.groups.length ||
      state.groups.length !== ui.groups.length || state.fields.length) return;
  const labels = inventory(ui);
  const members = state.groups.flat();
  if (members.length !== labels.length || new Set(members).size !== labels.length ||
      members.some(id => !labels[id])) return;
  const groups = state.groups.map(ids => ids.map(id => labels[id]!));
  const signature = (all: string[][]) => JSON.stringify(all.filter(g => g.length)
    .map(g => JSON.stringify(g.toSorted())).sort());
  if (signature(groups) !== signature(check.groups)) return;
  const contents = groups.flatMap((group, i) => group.length ? [{
    label: ui.groups[i]!.label, counts: groupCounts(ui, group),
  }] : []);
  const evidence = contents.map(g => g.label + " · " + g.counts).join(" / ");
  const uniform = contents.every(g => g.counts === contents[0]?.counts);
  const summary = uniform && contents.length > 1
    ? "Built " + contents.length + " groups, each with " + contents[0]!.counts + "."
    : "Built " + contents.map(g => g.counts).join(" and ") + ".";
  return { evidence, summary: summary.length <= 180 ? summary
    : "Built " + contents.length + " groups with the correct number of each kind of piece." };
}

// A learner can restart before offering the work. Short gestures such as
// "like that?" must stand alone, as they can also end a description.
export function presentsActivity(text: string) {
  const value = text.trim().toLowerCase().replace(/[’‘]/gu, "'").replace(/[.!?…。！？؟\s]+$/gu, "");
  const last = value.split(/[.!?…。！？؟\n]/u).at(-1)?.trim() ?? "";
  if (/\b(?:don't|do not|not yet|not ready|not (?:quite |really |even )?(?:done|finished)|not sure if|almost|nearly|before we move|hold on|give me|pause|stop|wait|stay here|warte|noch nicht)\b/iu.test(last)) return false;
  const phrase = (s: string) => s.replace(/[,;:–—\s]+/gu, " ").trim()
    .replace(/^(?:(?:well|so|okay|ok|yeah|please|now|just) )+/u, "").replace(/ (?:now|please|so|bitte)$/u, "");
  if (/^(?:(?:all )?done|there (?:you|we) go|like (?:this|that)|fertig)$/u.test(phrase(last))) return true;
  // An explicit check can also follow their explanation in the same sentence.
  const check = phrase(last.replace(/,?\s+(?:please|bitte)$/u, "").split(/[,;:–—]/u).at(-1) ?? "");
  return /^(?:i(?:'m| am) done|i(?:'ve| have) finished|here it is|i did it|that's my answer)$/u.test(check) ||
    /^(?:is (?:that|this|it|my (?:work|answer|model)) (?:good|correct|right|okay|ok|enough)|does (?:that|this|it) (?:work|look (?:good|right|correct))|how(?:'s| is) (?:that|this))$/u.test(check) ||
    /^(?:(?:can|could|would) you (?:please )?)?(?:check|look at) (?:this|that|it|my (?:answer|work|model))$/u.test(check) ||
    /^(?:ist (?:das|es) (?:so )?(?:richtig|gut)|stimmt das)$/u.test(check);
}

export function validateActivityState(ui: TutorActivityUI | null | undefined, state?: State) {
  if (!ui && !state) return;
  const invalid = () => new DomainError("INVALID_TUTOR_WORK", "Return only the pieces, links and field values allowed on this activity.");
  if (!ui || !state || state.groups.length !== ui.groups.length || state.fields.length !== ui.fields.length) throw invalid();
  if (ui.workspace) {
    if (!state.answers || state.links.length) throw invalid();
    try { validateDraft(ui.workspace, state.answers, true); } catch { throw invalid(); }
    return;
  }
  if (state.answers) throw invalid();
  const total = inventory(ui).length;
  const location = new Map<number, number>();
  for (const [i, group] of state.groups.entries()) {
    if (group.length > ui.groups[i]!.capacity) throw invalid();
    for (const id of group) {
      if (id >= total || location.has(id)) throw invalid();
      location.set(id, i);
    }
  }
  const edges = new Set<string>();
  for (const { from, to } of state.links) {
    if (ui.links === "none" || from === to || !location.has(from) || location.get(from) !== location.get(to) ||
        edges.has(from + "/" + to) || (ui.links === "undirected" && edges.has(to + "/" + from))) throw invalid();
    edges.add(from + "/" + to);
  }
  for (const [i, value] of state.fields.entries()) {
    const field = ui.fields[i]!;
    if (!value) continue;
    if (field.kind === "choice" && !field.options.includes(value) ||
        field.kind === "number" && (!/^(?:0|-?[1-9]\d{0,2})$/u.test(value) ||
          Number(value) < field.min || Number(value) > field.max)) throw invalid();
  }
}

// Derive the description on the server. Never trust a client-supplied
// interpretation, count, completion flag or evidence quote.
export function activityReadings(ui: TutorActivityUI, state: State, before = emptyActivity(ui)) {
  if (ui.workspace && state.answers) {
    const workspace = ui.workspace, answers = state.answers;
    const readings = describeDraft(workspace, answers);
    const fields = readings.map(({ label, answer }, i) => {
      const field = workspace.fields[i]!;
      const unit = "unit" in field && field.unit ? " " + field.unit : "";
      return label + ": " + (answer?.trim() ? answer.trim() + unit : "unanswered");
    });
    const changes = fields.filter((_, i) => readings[i]!.answer?.trim() &&
      JSON.stringify(answers[i]) !== JSON.stringify(before.answers?.[i]));
    return { kind: "activity" as const, groups: [] as string[], fields, unplaced: [] as string[], changes,
      changed: readings.some(r => !!r.answer?.trim()) };
  }
  const pieces = inventory(ui);
  const member = (id: number) => {
    const label = pieces[id]!;
    if (ui.links === "none" || pieces.indexOf(label) === pieces.lastIndexOf(label)) return label;
    return label + " #" + pieces.slice(0, id + 1).filter(p => p === label).length;
  };
  const group = (s: State, i: number) => {
    const ids = s.groups[i]!;
    const links = s.links.filter(l => ids.includes(l.from)).map(l =>
      member(l.from) + (ui.links === "directed" ? " → " : " ↔ ") + member(l.to));
    // In a link-free cluster even the reading is independent of tap order.
    const members = ids.map(member);
    const values = ui.layout === "cluster" && ui.links === "none"
      ? groupCounts(ui, members) : members.join(ui.layout === "sequence" ? " → " : ", ");
    return ui.groups[i]!.label + ": " + (values || "empty") + (links.length ? " (links: " + links.join(", ") + ")" : "");
  };
  const groups = state.groups.map((_, i) => group(state, i));
  const fields = state.fields.map((v, i) => ui.fields[i]!.label + ": " + (v.trim() || "unanswered"));
  // Returning a piece to the tray or clearing an answer changes context,
  // but an empty destination or field alone is never affirmative evidence.
  const changes = [...groups.filter((v, i) => state.groups[i]!.length && v !== group(before, i)),
    ...fields.filter((_, i) => state.fields[i]!.trim() && state.fields[i]!.trim() !== before.fields[i]!.trim())];
  const used = new Set(state.groups.flat());
  const unplaced = pieces.filter((_, id) => !used.has(id));
  return { kind: "activity" as const, groups, fields, unplaced, changes,
    changed: used.size > 0 || state.fields.some(v => !!v.trim()) };
}
