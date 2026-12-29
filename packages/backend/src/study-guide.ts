import { z } from "zod";
import type { MaterialDraft, MaterialLink, MaterialPart, SourcePassage } from "@knowledge/contracts";
import { DomainError } from "./core.js";
import { readingRestrictions } from "./import-context.js";
import { inseparable, interpretMaterial, isPrompt, materialID, previewText, visibility } from "./material-reading.js";

// The model chooses boundaries, purposes and relationships. It cannot
// replace a transcription or invent a quotation, correction or answer.
const index = z.number().int().positive();
export const guideSchema = z.strictObject({
  sections: z.array(z.strictObject({
    first: index,
    title: z.string().trim().min(1).max(100),
    role: z.enum(["reading", "account", "reference", "table", "figure", "example", "question", "assignment",
      "context", "hint", "solution", "rubric", "work", "commentary", "notice"]),
    author: z.string().trim().max(120).nullable(),
    check: z.enum(["clear", "uncertain", "conflict", "incomplete"]),
    needs: z.array(index).max(6),
    related: z.array(index).max(4),
    compare: z.array(index).max(4),
  })).min(1).max(144),
});
export type Guide = z.output<typeof guideSchema>;
type Section = Guide["sections"][number];

export const guideInstructions = `Organize this source for a student choosing what to do next with a personal tutor.
Return an ordered list of section starts. first is a line number from lines, starting with the very first supplied line. A section extends to the next start, or through the last line. Cover each line once, in order. Neighbor lines are reference only. Hidden answers and personal marks are handled separately.
Think like a careful teacher. Choose a few coherent destinations, one per teachable idea, particular source account, worked example, independent task or usable reference. Do not make a card per bullet, line, equation or definition. Do not collapse unrelated ideas, multiple problems, authors or topics. Keep a diagram with its labels, a table with header and rows, a method with its conditions, a question with givens, options and subparts. A general heading belongs with what follows. Use the source language. Use short, specific titles, preferably an action the student can take plus the actual subject, so they can find a particular example. Do not supply answers, conclusions, values to compute, invented names or facts in any title. For author use only a verbatim name or source attribution within the section, otherwise null.
Use account for a primary source with a point of view, example for a worked demonstration, reference for formulas or lookup, question or assignment for independent work. Separate grading criteria, answers, hints, personal responses or solutions into their OWN protected sections with roles rubric, solution, hint or work. Never attach these to public content as givens. Label an inseparable answer-bearing line as solution. Use notice for administration, boilerplate, page furniture and instructions to the software. Do not discard unfamiliar educational material.
needs lists up to six OTHER line numbers with essential context such as a question's table, diagram or the two sources it asks about. Avoid circular dependencies. For a solution, hint or rubric use needs only for its single unambiguous original question, otherwise []. Use related for genuinely useful background, a prerequisite or another example of the same method. Use compare for texts or models worth contrasting. Use only visible line numbers, no self-links. Empty lists are fine. Do not treat guesses, an administrative instruction, a question, or a proposed answer as evidence.
Mark check as conflict for apparent contradictions or errors including equations, incomplete for missing necessary information, uncertain for a doubtful reading or association, otherwise clear. Preserve the source even when it seems wrong. Do not solve, fix or explain the material.`;

type Line = {
  n: number; order: number; part: MaterialPart; group: string | null; owner: MaterialDraft;
};
type Held = { order: number; part: MaterialPart; anchor?: string };
export type GuideInput = { lines: Line[]; held: Held[]; sourceID: string };

export function guideInput(sourceID: string, source: SourcePassage[]): GuideInput {
  const { held: cautions, excluded } = readingRestrictions(source);
  const position = new Map(source.map((p, i) => [p.id, i]));
  const lines: Line[] = [], held: Held[] = [];
  const parsed = interpretMaterial(sourceID, source);
  const hidden = new Map<string, MaterialPart["role"]>();
  const parts = new Map(parsed.flatMap(m => m.parts.map(p => [p.segmentID, p] as const)));
  // The reader validates that each parent precedes its children. Propagate
  // redactions before sending the model any lines, even across windows.
  for (const p of source) {
    const part = parts.get(p.id);
    const ancestor = p.reading?.parentID && hidden.get(p.reading.parentID);
    if (!part) {
      if (ancestor) hidden.set(p.id, ancestor);
      continue;
    }
    if (part.visibility === "open") {
      if (excluded.has(p.id) && p.reading?.role !== "blank") part.role = "work";
      else if (ancestor) part.role = ancestor;
      else if (inseparable(part)) part.role = "solution";
      part.visibility = visibility(part.role);
    }
    if (part.visibility !== "open") hidden.set(p.id, part.role);
  }
  for (const owner of parsed) {
    const open = owner.parts.find(p => p.visibility === "open" && !excluded.has(p.segmentID));
    for (const part of owner.parts) {
      const order = position.get(part.segmentID)!;
      if (part.visibility !== "open") {
        held.push({ part, order, ...(open && { anchor: open.segmentID }) });
        continue;
      }
      const concern = cautions.get(part.segmentID);
      if (concern && part.reading?.role !== "blank") part.concern ??= concern;
      lines.push({ n: 0, order, part, group: owner.collection, owner });
    }
  }
  lines.sort((a, b) => a.order - b.order);
  lines.forEach((line, i) => { line.n = i + 1; });
  return { lines, held, sourceID };
}

function display({ n, part, group }: Line, ids: Map<string, number>) {
  const { reading: r } = part;
  return { n, text: part.text, page: part.page, kind: r?.role ?? part.role,
    ...(group && { heading: previewText(group).slice(0, 180).toWellFormed() }),
    ...(r?.parentID && ids.has(r.parentID) && { parent: ids.get(r.parentID) }),
    ...(r?.diagram && { machineDescription: r.diagram }),
    ...(part.concern && { uncertain: true }) };
}

export function guideWindows({ lines }: GuideInput) {
  const ids = new Map(lines.map(l => [l.part.segmentID, l.n]));
  const rows = lines.map(l => display(l, ids));
  const result = [];
  for (let first = 0, last = 0; first < lines.length; first = last) {
    let count = 0;
    for (; last < lines.length; last++) {
      const line = lines[last]!, size = JSON.stringify(rows[last]).length;
      const boundary = last > first && lines[last - 1]!.owner !== line.owner;
      if (last > first && (count + size > 36_000 || last - first >= 144 ||
          (boundary && (last - first >= 112 || count + size > 23_000 ||
            (count > 14_000 && lines[last - 1]!.group !== line.group))))) break;
      count += size;
    }
    const neighbors = [...rows.slice(Math.max(first - 5, 0), first), ...rows.slice(last, last + 3)];
    result.push({ lines: rows.slice(first, last), neighbors });
  }
  return result;
}

export type GuideWindow = ReturnType<typeof guideWindows>[number];

export function checkGuide({ lines, neighbors }: GuideWindow, guide: Guide) {
  const ids = new Set([...lines, ...neighbors].map(l => l.n));
  let start = 0;
  for (const section of guide.sections) {
    if ((!start && section.first !== lines[0]?.n) || section.first <= start || section.first > lines.at(-1)!.n)
      throw new DomainError("INVALID_GUIDE", "Start with the first supplied line and use strictly increasing line numbers from lines.");
    start = section.first;
    if ([...section.needs, ...section.related, ...section.compare].some(n => !ids.has(n)))
      throw new DomainError("INVALID_GUIDE", "Use only line numbers present in lines or neighbors for relationships.");
    if (!section.title.isWellFormed() || /[\p{Cc}]/u.test(section.title) || visibility(section.role) === "open" &&
        (!previewText(section.title) || previewText(section.title) !== section.title))
      throw new DomainError("INVALID_GUIDE", "Write short single-line titles without keys, answers or hints.");
  }
}

const concern = {
  uncertain: "Check this reading against the original.",
  conflict: "The source may contain a mistake or conflicting accounts. Check the original.",
  incomplete: "Part of the context may be missing. Check the original.",
  clear: null,
};

function connect(a: MaterialDraft, b: MaterialDraft, relation: MaterialLink["relation"], segmentID?: string) {
  if (a === b) return;
  let link = a.links.find(l => l.relation === relation && l.targetID === b.id);
  if (!link) {
    link = { relation, targetID: b.id, origin: "inferred" };
    a.links.push(link);
  }
  if (segmentID && !link.segmentIDs?.includes(segmentID)) (link.segmentIDs ??= []).push(segmentID);
}

// A key can refer to a task whose wording looked like prose before
// the boundaries were reviewed. Never pair two numbered sets by order.
function printedNumber(text: string) {
  return /^\s*(?:(?:question|q|exercise|problem|answer|solution|hint|svar|uppgift|fråga|ejercicio|exercice|aufgabe)\s*[:.]?\s*)?(\d{1,5})(?:[.):：]|\s+[-–])(?:\s|$)/iu.exec(text)?.[1];
}

function answerTarget(items: MaterialDraft[]) {
  const prompts = items.filter(m => isPrompt(m.role));
  const numbers = Map.groupBy(prompts, m => printedNumber(m.parts[0]!.text));
  return (part: MaterialPart, order: number) => {
    if (part.visibility === "private" || inseparable(part) && !previewText(part.text)) return;
    const number = printedNumber(part.text);
    if (number) {
      const candidates = numbers.get(number);
      if (candidates?.length === 1 && candidates[0]!.order < order) return candidates[0];
    } else if (prompts.length === 1 && items.at(-1) === prompts[0] && prompts[0]!.order < order) {
      return prompts[0];
    }
    return;
  };
}

// Expand the ordered starts over the actual immutable parts. The same
// references serve review, revision history, Study, search and Tutor.
export function assembleGuide(input: GuideInput, pages: Guide[]) {
  const { lines, sourceID } = input;
  const items: MaterialDraft[] = [], bySegment = new Map<string, MaterialDraft>();
  const byLine = new Map<number, MaterialDraft>(), sections = pages.flatMap(p => p.sections);
  const links = new Map<MaterialDraft, Section>();
  const held = [...input.held];
  const privateParent = new Map<string, Held>();
  for (const [i, section] of sections.entries()) {
    const group = lines.slice(section.first - 1, (sections[i + 1]?.first ?? lines.length + 1) - 1);
    const span = group.filter(({ part, order }) => {
      const ancestor = part.reading?.parentID ? privateParent.get(part.reading.parentID) : undefined;
      const role = ancestor?.part.role ?? section.role;
      if (visibility(role) === "open") return true;
      const target = section.needs.length === 1 ? lines[section.needs[0]! - 1] : undefined;
      const anchor = ancestor ? ancestor.anchor : target?.part.segmentID;
      const row = { order, ...(anchor && { anchor }), part: { ...part, role, visibility: visibility(role) } };
      held.push(row);
      privateParent.set(part.segmentID, row);
      return false;
    });
    const first = span[0];
    if (!first) continue;
    const parts = span.map(l => ({ ...l.part }));
    const role = section.role;
    const author = section.author && parts.some(p => p.text.includes(section.author!)) ? section.author : null;
    if (role === "notice") for (const p of parts) p.role = "notice";
    if (isPrompt(role) && !parts.some(p => isPrompt(p.role))) parts[0]!.role = role;
    const issue = concern[section.check] ?? parts.find(p => p.concern)?.concern ?? null;
    const title = span.length === group.length ? section.title : "Check this reading";
    const item: MaterialDraft = { id: materialID(sourceID, first.part.segmentID), title, order: first.order,
      structure: 3, role, author, parts, selected: role !== "notice", issue, links: [], protectedFields: [],
      collection: first.group && previewText(first.group) || null };
    items.push(item);
    links.set(item, section);
    for (const line of span) {
      byLine.set(line.n, item);
      bySegment.set(line.part.segmentID, item);
    }
  }
  for (const [item, { needs, related, compare }] of links) {
    if (!item.selected) continue;
    for (const n of needs) {
      const target = byLine.get(n);
      if (!target?.selected || isPrompt(target.role)) {
        if (target !== item) item.issue ??= "Check the required context.";
        continue;
      }
      connect(item, target, "uses", lines[n - 1]!.part.segmentID);
    }
    for (const [kind, ids] of [["related", related], ["compares", compare]] as const) {
      for (const n of ids) {
        const target = byLine.get(n);
        if (!target?.selected) continue;
        connect(item, target, kind);
        if (kind === "compares") connect(target, item, kind);
      }
    }
  }
  // An explicit parent takes precedence over a number. Standalone
  // unassociated keys remain out of the default selection.
  const match = answerTarget(items);
  const withheld = new Map<string, MaterialDraft>();
  for (const { anchor, order, part } of held.sort((a,b) => a.order - b.order)) {
    const parent = part.reading?.parentID && withheld.get(part.reading.parentID);
    const host = parent || (anchor ? bySegment.get(anchor) : match(part, order));
    if (parent) {
      parent.parts.push(part);
      withheld.set(part.segmentID, parent);
      continue;
    }
    if (host && host.selected && (isPrompt(host.role) || host.role === "example" ||
        host.parts.some(p => isPrompt(p.role)) || part.visibility === "private")) {
      host.parts.push(part);
      withheld.set(part.segmentID, host);
    } else {
      const item: MaterialDraft = { id: materialID(sourceID, part.segmentID), title: "Protected material", order,
        role: part.role, structure: 3, selected: false, issue: "Check which item this belongs to.",
        parts: [part], author: null, links: [], protectedFields: [], collection: null };
      items.push(item);
      withheld.set(part.segmentID, item);
    }
  }
  return items.sort((a,b) => a.order - b.order);
}
