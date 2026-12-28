import { and, between, eq, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Transaction } from "./database.js";
import { objectiveText, sourceKey } from "./objectives-design.js";
import { passages, sources } from "./schema.js";
import type { TutorLesson } from "./tutor-lesson.js";

type Figure = { description: string; page: number | null; region?: number[]; cited: boolean };

function words(text: string) {
  return new Set(text.toLowerCase().match(/[\p{L}]{3,}/gu)?.filter(w =>
    !/^(?:the|and|from|with|for|that|where|there|this|show|shows|figure|diagram|label|arrow)$/u.test(w)));
}

function overlap(description: string, context: Set<string>) {
  return [...words(description)].filter(w => context.has(w)).length;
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
    source: anchor.sourceId, anchorID: anchor.id, original: anchor.text,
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
  const related = words([current.prompt.text, ...evidence.map(e => e.quote)].join(" "));
  const selected = new Map<string, Figure>();
  for (const row of rows) {
    if (!evidence.some(e => e.sourceID === row.source && e.segmentID === row.anchorID &&
        objectiveText(row.original).includes(objectiveText(e.quote)))) continue;
    const description = objectiveText(row.text);
    if (!description || description.length > 420 || row.reading?.uncertainty ||
        /\b(?:answers?|solutions?|solved|therefore|hence|equals?|calculated)\b|https?:\/\/|[<>=]/iu.test(description)) continue;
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

export function relevantFigures(figures: Figure[], task: string) {
  const terms = words(task);
  const score = (f: Figure) => 2 * overlap(f.description, terms) + Number(f.cited);
  const givens = new Set(task.match(/\d+(?:[.,]\d+)?/gu));
  const orientation = (s: string) => /\b(horizontal|vertical) (?:bar|rod|beam|lever)\b/u.exec(s.toLowerCase())?.[1];
  const setup = orientation(task);
  return figures.filter(f => {
    if (score(f) < 3) return false;
    // Similar examples often carry a different setup or a worked value.
    // Prefer no figure to importing another exercise's numbers.
    const other = orientation(f.description);
    if (setup && other && setup !== other) return false;
    return !f.description.match(/\d+(?:[.,]\d+)?/gu)?.some(n => !givens.has(n));
  }).sort((a, b) => score(b) - score(a)).slice(0, 3);
}
