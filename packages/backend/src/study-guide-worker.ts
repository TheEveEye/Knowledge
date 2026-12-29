import type { JSONObject, ReadingPages, SourcePassage } from "@knowledge/contracts";
import type { AIService } from "./ai.js";
import { DomainError, hash, jsonObject, requireValue } from "./core.js";
import { recordFirstSection, recordImportReuse, withImportBatch } from "./import-work.js";
import type { ClaimedJob, JobQueue } from "./jobs.js";
import { visibility } from "./material-reading.js";
import { asJSON, structured } from "./structured.js";
import { assembleGuide, checkGuide, guideInput, guideInstructions, guideSchema, guideWindows, type Guide } from "./study-guide.js";

const parallel = 4;
const invalid = () => new DomainError("INVALID_CHECKPOINT", "A saved section does not match this reading. The original is unchanged.");

export async function planGuide(ai: AIService, queue: JobQueue, job: ClaimedJob, sourceID: string,
  source: SourcePassage[], signal: AbortSignal, scope?: ReadingPages) {
  const input = guideInput(sourceID, source, scope);
  const windows = guideWindows(input);
  const scoped = scope ? guideInstructions +
    `\nThis reading is limited to PDF pages ${scope.first}–${scope.last} of ${scope.total}. Treat a missing setup, continuation or definition as incomplete. Never infer an answer pairing or a premise from outside the selection.`
    : guideInstructions;
  const instructions = input.originals.length ? scoped +
    "\nSome pages could not be read. Use only this uninterrupted part of the reading. Flag missing premises or continuations as incomplete."
    : scoped;
  const key = hash([sourceID, instructions, windows]);
  const answers: Guide[] = [];
  let receipts = jsonObject(job.checkpoint.guideSections ?? {});
  for (const [k, raw] of Object.entries(receipts)) {
    const i = Number(k), row = jsonObject(raw);
    const parsed = guideSchema.safeParse(row.guide);
    if (!Number.isSafeInteger(i) || String(i) !== k || !windows[i] || !parsed.success ||
        row.signature !== hash([key, i, parsed.data])) throw invalid();
    checkGuide(windows[i]!, parsed.data);
    answers[i] = parsed.data;
  }
  recordImportReuse("study_guide", Object.keys(receipts).length);
  function progress(): JSONObject {
    const picks = answers.flatMap(a => a.sections.filter(s => visibility(s.role) === "open" && s.role !== "notice"));
    const previews = picks.slice(0, 5).map(s => {
      const { segmentID, page } = input.lines[s.first - 1]!.part;
      return { title: s.title, role: s.role, segmentID, page };
    });
    return { stage: "mapping", completed: answers.reduce((n, _, i) => n + windows[i]!.lines.length, 0),
      total: input.lines.length, sections: picks.length, previews };
  }
  if (windows.length) await queue.report(job, progress());
  // Drain dispatched work after a transient failure. The fenced writes
  // form one chain, so a failed lease or write stops the entire publisher.
  let writes = Promise.resolve(), next = 0, failure: { error: unknown } | undefined;
  async function run() {
    try {
      while (!failure && next < windows.length) {
        const i = next++, window = windows[i]!;
        if (answers[i]) continue;
        signal.throwIfAborted();
        const guide = await withImportBatch(i, () => structured(ai, job.userId, requireValue(job.selection), "study_guide",
          instructions, jsonObject(asJSON(window)), guideSchema, signal, true, 2, undefined, value => checkGuide(window, value)));
        writes = writes.then(async () => {
          signal.throwIfAborted();
          answers[i] = guide;
          recordFirstSection(job);
          receipts = { ...receipts, [i]: { guide: asJSON(guide), signature: hash([key, i, guide]) } };
          await queue.checkpoint(job, { ...job.checkpoint, guideSections: receipts }, progress());
        });
        await writes;
      }
    } catch (error) {
      failure ??= { error };
    }
  }
  await Promise.all(Array.from({ length: Math.min(windows.length, parallel) }, run));
  signal.throwIfAborted();
  if (failure) throw failure.error;
  return assembleGuide(input, answers);
}
