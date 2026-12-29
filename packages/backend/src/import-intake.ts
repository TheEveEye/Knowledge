import type { AISelection, JSONObject, ReadingPages, SourcePassage } from "@knowledge/contracts";
import { DomainError, invalidate, requireValue } from "./core.js";
import type { Transaction } from "./database.js";
import { batchPlan, extractionProgress, sourceBatches } from "./import-batches.js";
import { imports, jobs, type subjects } from "./schema.js";
import { readingPagesSchema } from "./reading-pages.js";
import { tutorSelection } from "./tutor-model.js";

type ImportSettings = { selection: AISelection; objectiveSelection?: AISelection; materialsOnly?: true; readingPages?: ReadingPages };

export function sameImportSelection(a: AISelection, b: AISelection) {
  return a.funding === b.funding && a.connectionID?.toLowerCase() === b.connectionID?.toLowerCase()
    && a.model === b.model && a.reasoning === b.reasoning;
}

/** Detailed curriculum preparation is opt-in. The ordinary import builds a source guide. */
export function importSettings(selection: AISelection, objectiveSelection?: AISelection | null, materialsOnly = false,
  readingPages?: ReadingPages): ImportSettings {
  if (readingPages !== undefined) {
    if (materialsOnly || objectiveSelection || !readingPagesSchema.safeParse(readingPages).success)
      throw new DomainError("INVALID_PAGES", "Choose a range of PDF pages for a study guide without learning objectives.");
    return { selection, readingPages };
  }
  if (materialsOnly) {
    if (objectiveSelection) throw new DomainError("INVALID_OBJECTIVE_SELECTION", "Choose analysis to prepare objectives.");
    return { selection, materialsOnly: true };
  }
  if (!objectiveSelection) return { selection };
  if (!sameImportSelection(selection, objectiveSelection) && !sameImportSelection(tutorSelection(selection), objectiveSelection)) {
    throw new DomainError("INVALID_OBJECTIVE_SELECTION", "Use the import connection and Tutor model for learning objectives.");
  }
  return { selection, objectiveSelection };
}

export function initialExtraction(segments: SourcePassage[], previous: JSONObject = {}, guide = false) {
  if (guide && segments.length) return { checkpoint: previous, progress: { stage: "mapping", completed: 0 } };
  const chunks = sourceBatches(segments);
  if (!chunks.length) throw new DomainError("EMPTY_SOURCE", "This source has no readable passages.");
  const checkpoint = { ...previous, batchPlan: batchPlan(chunks) };
  return { checkpoint, progress: extractionProgress(segments, chunks, checkpoint) };
}

/** The caller owns the subject lock. Only new uploads need a file-preparation step. */
export async function enqueueImport(tx: Transaction, subject: typeof subjects.$inferSelect, sourceID: string,
                                    settings: ImportSettings, segments?: SourcePassage[], rereadOf?: string) {
  const { userId, id: subjectId, revisionId } = subject;
  const { selection, objectiveSelection } = settings;
  const guide = !objectiveSelection && !settings.materialsOnly;
  const initial = segments ? initialExtraction(segments, {}, guide) : { checkpoint: {}, progress: { stage: "preparingSource", completed: 0 } };
  const draft = requireValue((await tx.insert(imports).values({ userId, subjectId, sourceId: sourceID,
    baseRevisionId: revisionId, selection, aiConnectionId: selection.connectionID,
    ...(guide && { draft: { guide:true } }) }).returning({ id: imports.id, version: imports.version }))[0]);
  // The grant is bound to the exact import settings so a later change
  // revokes it. The separate Tutor job applies its own model at enqueue.
  const input: JSONObject = { importID: draft.id, inputVersion: draft.version, objectiveSelection: objectiveSelection ? { ...selection } : null };
  if (guide) input.guide = true;
  if (settings.readingPages) input.readingPages = settings.readingPages;
  if (!segments) input.sourceID = sourceID;
  if (rereadOf) input.rereadOf = rereadOf;
  if (settings.materialsOnly) input.materialsOnly = true;
  const job = requireValue((await tx.insert(jobs).values({ userId, subjectId, importId: draft.id, kind: "import", input, ...initial,
    selection, aiConnectionId: selection.connectionID }).returning({ id: jobs.id }))[0]);
  await invalidate(tx, userId, "imports", subjectId, draft.version);
  return { importID: draft.id, jobID: job.id };
}
