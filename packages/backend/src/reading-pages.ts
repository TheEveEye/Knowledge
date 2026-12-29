import { z } from "zod";
import type { JSONObject, ReadingPages } from "@knowledge/contracts";
import { DomainError } from "./core.js";

const page = z.int().positive();
export const readingPagesSchema = z.strictObject({ first: page, last: page, total: page })
  .refine(({ first, last, total }) => first <= last && last <= total && (first > 1 || last < total),
    "Choose part of the PDF, or omit readingPages for the entire file.");

/** Recheck the grant against the immutable source on every claim, including
 * after page preparation. A lost or damaged range must never widen access. */
export function readingScope(source: { kind: string; readingPages: ReadingPages | null }, input: JSONObject) {
  // A retired storage-only job never authorized a model request.
  if ("materialsOnly" in input)
    throw new DomainError("INVALID_CHECKPOINT", "This import mode is unavailable. Start a new import.", 409);
  if (input.readingPages === undefined && source.readingPages === null) return;
  const parsed = readingPagesSchema.safeParse(input.readingPages);
  const saved = source.readingPages;
  if (!parsed.success || !saved || source.kind !== "pdf" || input.guide !== true ||
      input.objectiveSelection || input.recheck || parsed.data.first !== saved.first ||
      parsed.data.last !== saved.last || parsed.data.total !== saved.total) {
    throw new DomainError("INVALID_CHECKPOINT", "The page selection changed. Choose the pages to study again.", 409);
  }
  return parsed.data;
}

export function checkPageCount(range: ReadingPages, total: number) {
  if (!readingPagesSchema.safeParse(range).success || range.total !== total) {
    throw new DomainError("INVALID_PAGES", "The selected pages do not match this PDF. Choose the file and pages again.");
  }
}
