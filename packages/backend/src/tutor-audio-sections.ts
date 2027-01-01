import type { ReviewContext } from "./tutor-recording-context.js";
import { bytesPerMs } from "./tutor-recording-media.js";

// Two synchronized 24 kHz mono tracks. At 64 MiB combined, either
// individual inline data URL also fits under 50 MiB including base64.
export const singleReviewMs = Math.floor(64 * 1024 * 1024 / (2 * bytesPerMs));
type Span = { call: number; from: number; to: number };
export type ReviewSection = {
  context: ReviewContext;
  spans: Span[];
  momentIDs: number[];
};

// Partition the visit once, across reconnects. Prefer a pause before a
// new Tutor turn near the midpoint. Never replay a sample or leave a gap.
export function reviewSections(context: ReviewContext): ReviewSection[] {
  const { calls, moments } = context;
  let total = 0;
  const offsets = calls.map(c => {
    const offset = total;
    total += c.durationMs;
    return offset;
  });
  if (total <= singleReviewMs) return [{
    context, spans: calls.map(c => ({ call:c.call, from:0, to:c.durationMs })),
    momentIDs: moments.map(m => m.id),
  }];
  const count = Math.ceil(total / 600_000);
  let cursor = 0, spokenUntil = 0;
  const breaks: { time: number; tutor: boolean }[] = [];
  const positions = moments.map(m => {
    if (!m.call) return cursor;
    const offset = offsets[m.call - 1]!, last = offset + calls[m.call - 1]!.durationMs - 1;
    if (m.startMs === undefined) return cursor = Math.min(last, Math.max(offset, cursor));
    const time = Math.min(last, offset + m.startMs);
    if (!m.retired && m.kind !== "shared notebook") {
      if (time >= spokenUntil) breaks.push({ time, tutor: m.role === "tutor" });
      spokenUntil = Math.max(spokenUntil, offset + (m.endMs ?? m.startMs));
    }
    return cursor = time;
  });
  const cuts = [0];
  for (let i = 1; i < count; i++) {
    const target = Math.round(total * i / count);
    const nearest = breaks.filter(b => Math.abs(b.time - target) <= 20_000)
      .sort((a,b) => Number(b.tutor) - Number(a.tutor) || Math.abs(a.time - target) - Math.abs(b.time - target))[0];
    cuts.push(nearest?.time ?? target);
  }
  cuts.push(total);
  return cuts.slice(1).map((end, index) => {
    const start = cuts[index]!;
    const spans: Span[] = [];
    const localCalls = calls.flatMap((c,i) => {
      const from = Math.max(0, start - offsets[i]!), to = Math.min(c.durationMs, end - offsets[i]!);
      if (to <= from) return [];
      const call = spans.push({ call:c.call, from, to });
      const events = c.events.filter(e => e.atMs >= from && e.atMs < to)
        .map(e => ({ ...e, atMs:e.atMs - from }));
      return [{ ...c, call, durationMs:to - from, events }];
    });
    const included = moments.filter((_,i) => positions[i]! >= start && positions[i]! < end);
    const momentIDs = included.map(m => m.id);
    const localMoments = included.map((m,i) => {
      const local = { ...m, id:i+1 };
      if (m.call) {
        const n = spans.findIndex(s => s.call === m.call);
        const span = spans[n]!;
        local.call = n + 1;
        if (m.startMs !== undefined) local.startMs = Math.min(m.startMs, span.to) - span.from;
        if (m.endMs !== undefined) local.endMs = Math.min(m.endMs, span.to) - span.from;
      }
      if (m.questionMoment) {
        const prompt = momentIDs.indexOf(m.questionMoment);
        if (prompt < 0) delete local.questionMoment;
        else local.questionMoment = prompt + 1;
      }
      return local;
    });
    return { spans, momentIDs, context:{ ...context, calls:localCalls, moments:localMoments } };
  });
}
