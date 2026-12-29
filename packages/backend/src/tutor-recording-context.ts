import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { JSONObject } from "@knowledge/contracts";
import type { CredentialVault } from "./ai.js";
import { hash, jsonArray, requireValue, stringValue } from "./core.js";
import type { Database } from "./database.js";
import { entities, subjects, tutorSessions, tutorTurns } from "./schema.js";
import { describeWork, initialWork, validateWork, type TutorBoard, type TutorBoardWork } from "./tutor-board.js";
import { compareExercise } from "./tutor-exercise.js";
import { leverSketch } from "./tutor-sketch.js";
import type { TutorLesson } from "./tutor-lesson.js";
import { continuesSpokenTask } from "./tutor-live-question.js";
import type { VisibleSheet } from "./tutor-progressive.js";
import { presentedBoard } from "./tutor-plot.js";
import { captureError, marks, readParts, type Fragment, type RecordingEvent, type RecordedCall, type Recording } from "./tutor-recording-media.js";

export type Moment = {
  id: number; goal: number; version: number; kind: string; text: string;
  role?: "learner" | "tutor"; board?: number; call?: number; startMs?: number; endMs?: number;
  uncertain?: boolean; retired?: boolean; questionVersion?: number; questionMoment?: number;
};
type Work = { id: number; board: TutorBoard; work: TutorBoardWork; offered: boolean; topicOverview?: true; strokeCount?: number };
type Reference = {
  id: number; title: string; version: string; topic: string; intent: string; question: string;
  candidateOnly?: true;
  concepts: string[]; prerequisites: string[]; criteria: { meaning: string; excerpts: string[] }[];
  teaching: string[]; settings: { mode: string; scope: string; practice: string; feedback: string };
};
export type ReviewContext = {
  subject: string;
  goals: Reference[]; boards: Work[]; moments: Moment[];
  calls: { call: number; durationMs: number; events: RecordingEvent[]; issue: string | null }[];
  warnings: string[];
};

type VisualUse = { stream: string; version: number; question: string };

// Earlier journals lack the displayed question receipt. Keep the original
// reference and clear follow-ups. A mismatch retires the old association
// until a newly verified display explicitly reconnects it.
function possibleReference(prior: VisualUse | null | undefined, board: TutorBoard, current: VisualUse) {
  if (!current.question || prior === null || prior && prior.stream !== current.stream) return false;
  const earlier = prior?.question ?? board.instructions;
  const relation = compareExercise(earlier, current.question);
  if (relation === "conflict") return false;
  // A claim to check can add a number absent from the drawing. Match
  // the public geometry, labels and descriptions from the spoken task
  // itself before considering a weaker text match. This does not grant
  // access to ink, prove exact timing or connect a reply for grading.
  if (board.sketch) {
    const restored = leverSketch(current.question, board.id);
    if (restored) return hash(restored) === hash(board);
  }
  if (prior?.version === current.version) return true;
  const quantities = (text: string): string[] => text.match(/[-+−]?\d+(?:[.,]\d+)?/gu) ?? [];
  const previous = quantities(earlier);
  if (previous.length && quantities(current.question).some(value => !previous.includes(value))) return false;
  return !prior || relation === "same" || continuesSpokenTask(current.question);
}

// Store an exact, bounded projection of this lesson. No submitted answer is
// replaced by its old grade. Never import a recap, private draft or prior attempt.
export async function lessonContext(db: Database, row: Pick<Recording, "userId" | "subjectId" | "sessionId" | "latestId">,
  calls: readonly Pick<RecordedCall, "streamId" | "ordinal">[],
  sessionGoals?: Map<string, number>): Promise<ReviewContext> {
  const { userId, subjectId } = row;
  return db.transaction(async tx => {
    const subject = requireValue((await tx.select({ name: subjects.name }).from(subjects)
      .where(and(eq(subjects.userId, userId), eq(subjects.id, subjectId))))[0]);
    const goals: Reference[] = [], boards: Work[] = [], moments: Moment[] = [];
    const warnings = new Set<string>(), visited = new Set<string>(), snapshots = new Map<string, number>();
    const numbers = new Map(calls.map(c => [c.streamId, c.ordinal]));
    const held = new Map<string, { moment: Moment; support: string }>();
    const workspace = (board: TutorBoard, work: TutorBoardWork, offered: boolean, topicOverview = false) => {
      validateWork(board, work);
      // The visual review never needs a second copy of point-by-point ink.
      const strokeCount = work.strokes.length;
      const structured = strokeCount ? { ...work, strokes: [] } : work;
      const key = hash([board, structured, strokeCount, offered, topicOverview]);
      let id = snapshots.get(key);
      if (id === undefined) {
        id = boards.length + 1;
        boards.push({ id, board, work: structured, offered, ...(strokeCount && { strokeCount }),
          ...(topicOverview && { topicOverview: true }) });
        snapshots.set(key, id);
      }
      return id;
    };
    let id = row.sessionId;
    for (;;) {
      if (visited.has(id)) throw captureError();
      visited.add(id);
      const [saved] = await tx.select({ state: tutorSessions.state, finished: tutorSessions.finished }).from(tutorSessions)
        .where(and(eq(tutorSessions.userId, userId), eq(tutorSessions.subjectId, subjectId), eq(tutorSessions.id, id)));
      if (!saved?.finished) throw captureError();
      const lesson = saved.state as unknown as TutorLesson;
      if ((lesson.liveRoot ?? id) !== row.sessionId || lesson.settings.sourceIDs.length) throw captureError();
      const { objective, guide, settings, material } = lesson;
      const keys = [...new Set([objective.conceptID, ...objective.conceptIDs, ...objective.prerequisiteConceptIDs])];
      const concepts = await tx.select({ id: entities.id, name: sql<string>`${entities.record}->'fields'->>'name'` }).from(entities)
        .where(and(eq(entities.userId, userId), eq(entities.subjectId, subjectId), inArray(entities.id, keys)));
      const names = new Map(concepts.map(c => [c.id, c.name]));
      const labels = (ids: string[]) => ids.flatMap(key => names.get(key) ? [names.get(key)!] : []);
      const teaching = [material?.outcome, material?.explanation, material?.connection, material?.misconception,
        ...(lesson.resources?.aids ?? []).flatMap(a => [a.explanation, a.connection, a.misconception])];
      const goal = goals.length + 1;
      sessionGoals?.set(id, goal);
      goals.push({ id: goal, title: objective.title, version: objective.version, topic: guide?.title ?? "", intent: objective.teachingIntent,
        ...("pendingGoal" in lesson && { candidateOnly: true as const }),
        question: settings.question, concepts: labels([...new Set([objective.conceptID, ...objective.conceptIDs])]),
        prerequisites: labels(objective.prerequisiteConceptIDs),
        criteria: objective.criteria.map(c => ({ meaning: c.meaning, excerpts: c.evidence.map(e => e.quote) })),
        teaching: [...new Set(teaching.filter((x): x is string => !!x))],
        settings: { mode: settings.mode, scope: settings.scope, practice: settings.practice, feedback: settings.feedback } });
      const turns = await tx.select({ version: tutorTurns.version, action: tutorTurns.action, payload: tutorTurns.payload })
        .from(tutorTurns).where(and(eq(tutorTurns.userId, userId), eq(tutorTurns.subjectId, subjectId), eq(tutorTurns.sessionId, id)))
        .orderBy(asc(tutorTurns.version));
      const retired = new Set(turns.flatMap(t => [t.payload.retiredVoice, t.payload.replaces]).filter(x => typeof x === "number"));
      const previous = new Map<string, Moment>();
      const references = new Map<string, VisualUse | null>();
      let display: number | undefined;
      let next = "";
      for (const { version, action, payload: p } of turns) {
        if (action === "finish") { next = stringValue(p.nextSessionID); break; }
        // A confirmed handoff can arrive after the learner answered.
        // Relabel the one original audio interval, keeping its actual
        // display, instead of creating a second utterance on a new board.
        if (p.recoveredFrom) {
          const origin = p.recoveredFrom as JSONObject;
          const source = held.get([origin.sessionID, origin.version, origin.phraseID, origin.revision].join("/"));
          if (p.speech && source && !source.moment.retired && source.moment.call === numbers.get(stringValue(p.streamID))) {
            source.moment.goal = goal;
            source.moment.kind = "reply before display confirmation" + source.support;
            delete source.moment.uncertain;
          }
          continue;
        }
        if (action === "challenge" || action === "later") continue;
        const task = p.sample as JSONObject | undefined;
        const board = (p.board ?? task?.board) as TutorBoard | undefined;
        const submitted = p.inputAction === "board" || p.workOffered === true || !!task?.entry ||
          (action !== "live" && (p.inputAction === "answer" || p.inputAction === "check"));
        const working = board ?? (display && boards[display - 1]?.board);
        // A temporary illustration can be the subject of one response.
        // Never install it as the underlying task for subsequent speakers.
        if (board && !task?.entry) display = workspace(board, initialWork(board), false);
        let work = task?.entry && board ? workspace(board, initialWork(board), false) : display;
        if (submitted && working && (task?.work || p.work)) {
          work = workspace(working, (task?.work ?? p.work) as TutorBoardWork, true);
        }
        const newBoard = p.nextBoard as TutorBoard | undefined;
        if (newBoard) display = workspace(newBoard, initialWork(newBoard), false);
        const entries = jsonArray(p.messages) as unknown as TutorLesson["history"];
        const speech = p.speech as JSONObject | undefined;
        const changedQuestion = speech && jsonArray(speech.contextVersions).some(v => typeof v === "number" && retired.has(v));
        const stream = stringValue(p.streamID);
        const call = numbers.get(stream);
        const questionVersion = Number(p.questionID);
        // A visible reference supplies givens for this turn only. Its
        // journal snapshot can contain unsubmitted edits. Only the explicit
        // submission path above may include those edits in audio review.
        const sheet = speech?.illustration as VisibleSheet | undefined;
        let reference: number | undefined;
        if (!submitted && speech && sheet && !retired.has(version)) {
          const current = { stream, version: questionVersion, question: stringValue(speech.question) };
          const confirmed = speech.illustrationQuestionVersion;
          const matches = confirmed === undefined
            ? possibleReference(references.get(sheet.board.id), sheet.board, current)
            : confirmed === questionVersion;
          if (!changedQuestion && !retired.has(questionVersion) &&
              Number.isSafeInteger(questionVersion) && questionVersion > 0 && matches) {
            references.set(sheet.board.id, current);
            const givens = initialWork(sheet.board);
            reference = workspace(sheet.board, givens, false, sheet.topicOverview);
            if (hash(sheet.work) !== hash(givens)) {
              warnings.add("A supporting visual shows its original content. Unsubmitted edits are excluded.");
            }
          } else {
            references.set(sheet.board.id, null);
            warnings.add("A visual could not be matched to the current question and was omitted.");
          }
        }
        if (stream && !call) warnings.add("A journal contribution has no matching audio connection.");
        for (const message of entries) {
          const { live, role, text } = message;
          if (!text || live?.withdrawn) continue;
          const detached = p.handoff || live?.promptVersion === 0;
          // The original task can stay in session state for many spoken
          // exercises. Its presence does not put it on the learner's page.
          const liveTask = live && !submitted && !sheet && !live.visual && !live.blocked && !live.uncertain &&
            !changedQuestion && !retired.has(questionVersion) && questionVersion === live.promptVersion;
          const ref = detached ? undefined : role === "tutor" ? (!live || newBoard ? display : undefined) :
            reference ?? (!live || submitted || liveTask ? work : undefined);
          const timed = live && call && p.inputAction === "voice";
          if (live?.visual) warnings.add("Some speech referred to a photo or camera view that is unavailable in this review.");
          const moment: Moment = { id: moments.length + 1, goal, version,
            kind: detached ? "question change, task uncertain" : timed ? (live.visual ? "speech about a visual" : "speech") :
              live ? "typed" : role === "tutor" ? "task or reply" : "submitted",
            text, role: role === "student" ? "learner" : "tutor",
            ...(ref && { board: ref }), ...(call && { call }),
            ...(timed && { startMs: live.startMs, endMs: live.endMs }),
            ...((detached || live?.uncertain || changedQuestion) && { uncertain: true }), ...(retired.has(version) && { retired: true }) };
          if (live) {
            if (role === "student" && !detached) {
              const support = reference ? speech?.illustrationQuestionVersion === undefined
                ? " with a possible visual reference" : " with a visible supporting reference" : p.liveAssistance ? " after earlier support" : "";
              moment.kind += support;
              // A task change can settle the destination of the reply,
              // never the help the speaker had when they started it.
              if (timed && live.heldForTransition && !changedQuestion && p.heldTransition) {
                held.set([id, version, live.phraseID, live.revision].join("/"), { moment, support });
              }
              if (speech && !live.blocked && !live.requestedVisual && !moment.uncertain && !moment.retired &&
                  !speech.displayedCheckVersion && Number.isSafeInteger(questionVersion) && questionVersion > 0) {
                moment.questionVersion = questionVersion;
              }
            }
            const key = live.streamID + "/" + live.phraseID;
            const earlier = previous.get(key);
            if (earlier) earlier.retired = true;
            previous.set(key, moment);
          }
          moments.push(moment);
        }
        if (!entries.length && (newBoard || submitted || action === "preferences")) {
          const ref = submitted ? work : display;
          moments.push({ id: moments.length + 1, goal, version,
            kind: submitted ? "work" : action, text: submitted ? "Shared work" : newBoard?.instructions ?? "Teaching preferences changed",
            ...(submitted && { role: "learner" }), ...(ref && { board: ref }), ...(call && { call }) });
        }
      }
      if (!next) {
        if (id !== row.latestId) throw captureError();
        break;
      }
      id = next;
    }
    return { subject: subject.name, goals, moments, boards, calls: [], warnings: [...warnings] };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

// Retain intelligible speech that never became a journal contribution.
// Do not double count a repeated transcript delta as another answer.
export async function addCallContext(db: Database, vault: CredentialVault, row: Recording, call: RecordedCall,
  context: ReviewContext, media?: { fragments: Fragment[]; events: RecordingEvent[] }) {
  const fragments: Fragment[] = [], events: RecordingEvent[] = [];
  if (media) {
    fragments.push(...media.fragments);
    events.push(...media.events);
  } else {
    for await (const part of readParts(db, vault, row, call)) {
      fragments.push(...part.fragments);
      events.push(...part.events);
    }
  }
  const phone = marks(vault, row, call);
  for (const m of phone) events.push({ kind: "Phone · " + m.kind, atMs: m.elapsedMs });
  if (!phone.some(m => m.kind === "ended")) context.warnings.push("Call " + call.ordinal + " is missing device timing events.");
  const timed = context.moments.filter(m => m.call === call.ordinal && m.startMs !== undefined)
    .sort((a, b) => a.startMs! - b.startMs!);
  const added: Fragment[] = [];
  for (const f of fragments.sort((a, b) => a.startMs - b.startMs)) {
    if (timed.some(m => m.role === f.role && f.startMs >= m.startMs! - 100 && f.endMs <= m.endMs! + 100)) continue;
    const previous = added.at(-1);
    if (previous && previous.role === f.role && f.startMs >= previous.startMs && f.startMs - previous.endMs <= 650 &&
        previous.text.length < 500) {
      previous.text += f.text;
      previous.endMs = Math.max(previous.endMs, f.endMs);
    } else added.push({ ...f });
  }
  const extra: Moment[] = [];
  for (const f of added) {
    if (!f.text.trim()) continue;
    const nearest = timed.findLast(m => m.startMs! <= f.startMs);
    const previous = context.moments.findLast(m => m.call !== undefined && m.call < call.ordinal);
    extra.push({ id: 0, goal: nearest?.goal ?? timed[0]?.goal ?? previous?.goal ?? 1,
      version: 0, kind: "additional live caption", call: call.ordinal, uncertain: true, ...f, text: f.text.trim() });
  }
  // An acknowledgment can be committed before the longer answer it
  // interrupted. Reorder spoken slots within this call, preserving the
  // original task/board references and the order of untimed lesson events.
  if (timed.length) {
    let spoken = 0, caption = 0;
    const ordered: Moment[] = [];
    for (const m of context.moments) {
      if (m.call !== call.ordinal || m.startMs === undefined) { ordered.push(m); continue; }
      const current = timed[spoken++]!;
      while (caption < extra.length && extra[caption]!.startMs! < current.startMs!) ordered.push(extra[caption++]!);
      ordered.push(current);
      if (spoken === timed.length) ordered.push(...extra.slice(caption));
    }
    context.moments = ordered;
  } else if (extra.length) {
    const next = context.moments.findIndex(m => m.call !== undefined && m.call > call.ordinal);
    context.moments.splice(next < 0 ? context.moments.length : next, 0, ...extra);
  } else context.warnings.push("Call " + call.ordinal + " has no timed transcript.");
  context.moments.forEach((m, i) => { m.id = i + 1; });
  if (events.some(e => e.kind.includes("timing gap") || e.kind.includes("overlapping output"))) {
    context.warnings.push("Some audio times in call " + call.ordinal + " are approximate. Check each speaker separately.");
  }
  context.calls.push({ call: call.ordinal, durationMs: call.durationMs, events: events.sort((a,b) => a.atMs - b.atMs), issue: call.issue });
}

export function modelContext(context: ReviewContext) {
  // Link only an immediately preceding prompt after ordering the
  // captions. A question can remain active on the board through a long
  // discussion without every comment being an answer to it.
  let previous: Moment | undefined, lastSpoken: Moment | undefined;
  const moments = context.moments.map(({ questionVersion, ...m }) => {
    if (m.kind === "shared notebook") return m;
    const prompt = previous;
    // Live may timestamp the final punctuation separately, after the
    // journal already included it. Keep the extra caption and its ID, but
    // a duplicate mark from the same speaker is not an intervening turn.
    // The next task can appear between the speech and its punctuation.
    const punctuation = m.kind === "additional live caption" && m.role === "tutor" &&
      lastSpoken?.role === m.role && m.goal === lastSpoken.goal && m.call === lastSpoken.call &&
      lastSpoken.endMs !== undefined && m.startMs !== undefined &&
      m.startMs >= lastSpoken.endMs && m.startMs - lastSpoken.endMs <= 1000 &&
      /^[.!?。！？؟]$/u.test(m.text) && lastSpoken.text.endsWith(m.text);
    if (!m.retired && !punctuation) {
      previous = m;
      if (m.startMs !== undefined) lastSpoken = m;
    }
    return prompt?.role === "tutor" && prompt.goal === m.goal && prompt.version === questionVersion &&
      (prompt.call === undefined || prompt.call === m.call)
      ? { ...m, precedingQuestionMoment: prompt.id } : m;
  });
  return { ...context, moments, boards: context.boards.map(({ id, board, work, offered, strokeCount }) => {
    const description = describeWork(board, work);
    const { id: _board, ...visible } = description.board;
    return { ...description, board: visible, id, offered, strokeCount: strokeCount ?? description.strokeCount };
  }) };
}

export function displayContext(context: ReviewContext) {
  return { ...context, boards: context.boards.map(item => ({ ...item, board: presentedBoard(item.board) })) };
}
