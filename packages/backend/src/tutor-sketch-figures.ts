import { and, between, eq, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Transaction } from "./database.js";
import { objectiveText, sourceKey } from "./objectives-design.js";
import { loadMaterialEvidence } from "./material-evidence.js";
import { passages, sources } from "./schema.js";
import type { TutorLesson } from "./tutor-lesson.js";
import { diagramRelations, qualifiedDiagram } from "./tutor-diagram-facts.js";
import { diagramClaim, diagramGrounding, diagramLabelKey, diagramNumbers, diagramPremises, diagramValues } from "./tutor-sketch-values.js";

type Figure = { description: string; page: number | null; region?: number[]; cited: boolean };

function words(text: string) {
  return new Set(text.toLowerCase().match(/[\p{L}]{3,}/gu)?.filter(w =>
    !/^(?:the|and|from|with|for|that|where|there|this|show|shows|figure|diagram|label|arrow)$/u.test(w)));
}

function overlap(description: string, context: Set<string>) {
  return [...words(description)].filter(w => context.has(w)).length;
}

function usableFigure(text: string) {
  return text.length > 0 && text.length <= 420 && !diagramClaim.test(text);
}

// The verified objective can cite a formula or a contrast rather than the
// figure that best depicts the current task. Look only at figures near the
// active citations on the same page. Never retrieve a page of raw answers.
export async function sketchFigures(tx: Transaction, owner: { userId: string; subjectId: string }, lesson: TutorLesson) {
  const { current, settings, objective } = lesson;
  if (settings.sourceIDs.length) return [];
  const evidence = objective.criteria.filter(c => current.targetCriterionIDs?.includes(c.id))
    .flatMap(c => c.evidence).filter(e => objectiveText(e.quote)).slice(0, 24);
  if (!evidence.length) return [];
  const anchor = alias(passages, "figure_anchor");
  const rows = await tx.select({
    source: anchor.sourceId, anchorID: anchor.id, original: anchor.text, anchorReading: anchor.reading,
    id: passages.id, page: passages.page, text: passages.text, reading: passages.reading,
  }).from(anchor).innerJoin(sources, and(eq(sources.userId, anchor.userId), eq(sources.subjectId, anchor.subjectId),
    eq(sources.id, anchor.sourceId), eq(sources.status, "ready"), eq(sources.archived, false)))
    .innerJoin(passages, and(eq(passages.userId, anchor.userId), eq(passages.subjectId, anchor.subjectId),
      eq(passages.sourceId, anchor.sourceId), sql`${passages.reading}->>'role' = 'figure'`,
      or(eq(passages.id, anchor.id), settings.scope === "required" ? undefined :
        and(eq(passages.page, anchor.page), sql`${passages.section} IS NOT DISTINCT FROM ${anchor.section}`,
          between(passages.ordinal, sql`${anchor.ordinal} - 8`, sql`${anchor.ordinal} + 8`)))))
    .where(and(eq(anchor.userId, owner.userId), eq(anchor.subjectId, owner.subjectId),
      or(...evidence.map(e => and(eq(anchor.sourceId, e.sourceID), eq(anchor.id, e.segmentID))))))
    .orderBy(anchor.sourceId, anchor.ordinal, passages.ordinal);
  const permits = await loadMaterialEvidence(tx, owner, rows.map(r => r.source), rows.flatMap(r => [r.id, r.anchorID]));
  const related = words([current.prompt.text, ...evidence.map(e => e.quote)].join(" "));
  const selected = new Map<string, Figure>();
  for (const row of rows) {
    if (!permits(row.source, row.anchorID, row.original, row.anchorReading) ||
        !permits(row.source, row.id, row.text, row.reading)) continue;
    if (!evidence.some(e => e.sourceID === row.source && e.segmentID === row.anchorID &&
        objectiveText(row.original).includes(objectiveText(e.quote)))) continue;
    const description = objectiveText(row.text);
    if (row.reading?.uncertainty || !usableFigure(description)) continue;
    const key = sourceKey(row.source, row.id);
    const cited = row.id === row.anchorID;
    if (!cited && (selected.has(key) || overlap(description, related) < 2)) continue;
    const region = row.reading?.region;
    const valid = region?.length === 4 && region.every(n => Number.isInteger(n) && n >= 0 && n <= 1000)
      && region[0]! < region[2]! && region[1]! < region[3]!;
    selected.set(key, { description, page: row.page, ...(valid && { region }), cited });
  }
  return [...selected.values()];
}

function directions(text: string) {
  return text.toLowerCase().match(/\b(?:horizontal|vertical|left|right|above|below|north|south|east|west)\b/gu) ?? [];
}

// For prose outside the placement grammar, keep each side's quantities
// together. If the task has two sides, an unassigned load is ambiguous.
function sides(text: string) {
  const result = new Map<string, Set<string>>();
  for (const clause of text.split(/[.,;] | and | while /iu)) {
    const side = directions(clause).filter(d => d === "left" || d === "right");
    if (side.length === 1) result.set(side[0]!, diagramValues(clause));
  }
  return result;
}

export function relevantFigures(figures: Figure[], task: string) {
  const setup = diagramPremises(task);
  const qualified = (s: string) => qualifiedDiagram.test(s.replace(/\bnot to scale\b/giu, ""));
  if (!setup || qualified(setup)) return [];
  const terms = words(setup);
  const score = (f: Figure) => 2 * overlap(f.description, terms) + Number(f.cited);
  const grounded = diagramGrounding(task);
  const headings = new Set(directions(setup));
  const facts = diagramRelations(setup), loads = sides(setup);
  const ranked = figures.filter(f => {
    if (!usableFigure(f.description) || score(f) < 3) return false;
    // Similar examples often carry a different setup or a worked value.
    // Prefer no figure to importing another exercise's numbers.
    if (qualified(f.description) || !grounded(f.description)) return false;
    // Sharing names alone cannot license a sale, location or direction.
    // Compare the actual stated links whenever either side names them.
    const described = diagramRelations(f.description);
    if (facts || described) return !!(facts && described && [...described].every(key => facts.has(key)));
    if (directions(f.description).some(term => !headings.has(term))) return false;
    if (loads.size === 2) {
      const assigned = sides(f.description);
      if (!assigned.size && diagramValues(f.description).size) return false;
      for (const [side, values] of assigned) if ([...values].some(n => !loads.get(side)?.has(n))) return false;
    }
    return true;
  }).sort((a, b) => score(b) - score(a));
  const unique = new Map<string, Figure>();
  for (const f of ranked) {
    const key = diagramLabelKey(diagramNumbers(f.description));
    if (!unique.has(key)) unique.set(key, f);
    if (unique.size === 3) break;
  }
  return [...unique.values()];
}
