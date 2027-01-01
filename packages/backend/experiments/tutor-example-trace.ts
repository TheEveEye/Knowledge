// Offline replay of the optional in-lesson example. This is separate from
// independent Practice. Only the caller holds the synthetic inputs and trace.
import { hash } from "../src/core.js";
import { freshQuestion } from "../src/tutor-application.js";
import type { TutorLesson, TutorTurn } from "../src/tutor-lesson.js";
import type { TeachingPlan } from "./tutor-teaching-shadow.js";

type Scope = TeachingPlan["scope"];
type Board = TutorLesson["current"]["board"];
type Address = { userId: string; subjectId: string; sessionId: string; version: number; boardId: string };
type Saved = Address & {
  action: string; objectiveId: string; objectiveVersion: string;
  payload: {
    episodeID: string; inputAction: string; move: string;
    messages: TutorLesson["history"]; targets: string[]; nextTargets: string[];
    assistanceBefore: string[]; helped: string[]; nextBoard: Board | null;
    disputed: TutorTurn["challenge"] | null;
  };
};
type Local =
  | { kind: "display"; text: string; button: boolean }
  | { kind: "select"; offer: string; request: TutorTurn }
  | { kind: "reopenHelp"; text: string }
  | { kind: "interrupt" | "abandon" };
// The render, tap, interruption and explicit correction link are synthetic.
// A turn does not store the client's operation ID. Supply it only from the
// call that returned the matching session and version.
export type ExampleEvent = { revisionId: string } & (
  (Address & Local) | (Address & { kind: "save"; promptVersion: number }) |
  (Saved & { kind: "commit"; operationID?: string; corrects?: number })
);
type Previous = { scope: Scope; taskVersion: string; prompt: string };
type Fact =
  | { kind: "display" | "resume"; version: number; button: boolean }
  | { kind: "select" | "interrupt" | "abandon" | "install" | "helpSaved" | "reopenHelp"; version: number }
  | { kind: "dispute"; version: number; concerns: number }
  | { kind: "submission"; version: number; promptVersion: number; recordedHelpBefore: boolean;
      messageIndex: number; corrects?: number };

// Pass the planner's exampleAfterHelp alongside a snapshot taken at offer
// time. A later lesson snapshot cannot reproduce what was available then.
export function traceExample(scope: Scope, lesson: TutorLesson, help: Saved, canTryExample: boolean,
  exampleAfterHelp: (lesson: TutorLesson) => { focus: { id: string }; prompt: string } | undefined,
  previous: readonly Previous[], events: readonly ExampleEvent[]) {
  const { current, resources, objective } = lesson;
  const { criterionID } = scope;
  const target = (ids: string[]) => ids.length === 1 && ids[0] === criterionID;
  const here = (row: Address) => row.userId === scope.userId && row.subjectId === scope.subjectId &&
    row.sessionId === help.sessionId;
  const bound = (row: Saved) => row.objectiveId === objective.id && row.objectiveVersion === scope.objectiveVersion &&
    row.action === row.payload.inputAction && target(row.payload.targets) && row.payload.episodeID === row.boardId;
  const last = lesson.history.at(-1);
  if (!canTryExample || !here(help) || !bound(help) || !target(help.payload.helped) ||
      hash(objective) !== scope.proof || objective.version !== scope.objectiveVersion ||
      resources?.proof !== scope.proof || !resources.edition || current.boardCases?.length ||
      current.board.id !== help.boardId || current.episodeID !== help.payload.episodeID ||
      !last || last.live || last.copiedFrom || last.role !== "tutor" || last.action !== help.action ||
      last.version !== help.version || current.prompt.version !== help.version || current.prompt.text !== last.text ||
      !["hint", "explain", "ask"].includes(help.action) || !help.payload.messages.length ||
      hash(lesson.history.slice(-help.payload.messages.length)) !== hash(help.payload.messages)) return;
  const choice = exampleAfterHelp(lesson);
  if (choice?.focus.id !== criterionID) return;
  const { prompt } = choice;
  const candidates = resources.examples.filter(e => e.prompt === prompt);
  const [task] = candidates;
  if (candidates.length !== 1 || !task?.version || task.criterionID !== criterionID || task.role !== "application") return;
  const prior = previous.filter(p => hash(p.scope) === hash(scope));
  if (prior.some(p => p.taskVersion === task.version) || !freshQuestion(prior.map(p => p.prompt), prompt)) return;

  const facts: Fact[] = [];
  // Freeze this in memory before the tap. A different edition or mapping
  // can otherwise produce the same words on a later replay.
  const offer = hash([scope, help.sessionId, help.version, help.boardId, last.text, resources.edition, task]);
  const trace: { offer: string; sessionId: string; helpVersion: number; edition: string; taskVersion: string; facts: Fact[];
    installed?: Previous & { boardId: string }; unlinkedAt?: number } = {
    offer, sessionId: help.sessionId, helpVersion: help.version, edition: resources.edition, taskVersion: task.version, facts,
  };
  let version = help.version, boardId = help.boardId, promptVersion = help.version, text = last.text;
  let visible = false, button = false, interrupted = false, helped = false;
  let selection: string | undefined;
  const submissions = new Set<number>();
  const disputed = new Set<number>();
  const commits = new Map<number, string>();
  for (const [index, e] of events.entries()) {
    // Preserve the verified prefix. Never bridge a missing or stale event.
    const stop = () => ({ ...trace, unlinkedAt: index });
    if (!here(e) || e.revisionId !== scope.revisionId) return stop();
    // An identical receipt can arrive again after reconnect, even for
    // the outgoing board. Never accept two versions of the same turn.
    if (e.kind === "commit") {
      const key = hash(e);
      if (commits.get(e.version) === key) continue;
      if (commits.has(e.version)) return stop();
      commits.set(e.version, key);
    }
    if (e.boardId !== boardId) return stop();
    // Autosave has a receipt but no turn. Don't read the draft or infer a
    // save from a version gap. The displayed prompt keeps its own version.
    if (e.kind === "save") {
      if (!trace.installed || e.version !== version + 1 || e.promptVersion !== promptVersion) return stop();
      version = e.version;
      continue;
    }
    if (e.kind !== "commit") {
      if (e.version !== version) return stop();
      if (e.kind === "display") {
        if (e.text !== text) return stop();
        visible = true;
        button = e.button;
        facts.push({ kind: interrupted ? "resume" : "display", version, button });
        interrupted = false;
      } else if (e.kind === "select") {
        const r = e.request;
        if (!visible || !button || selection || e.offer !== offer || r.action !== "next" || r.expectedVersion !== version ||
            r.boardID !== boardId || r.message || r.draft || r.liveAssistance || r.work.strokes.length ||
            hash(r.work) !== hash(current.work)) return stop();
        selection = r.operationID;
        facts.push({ kind: "select", version });
      } else if (e.kind === "reopenHelp") {
        // Expanding the earlier conversation can expose a step again
        // without changing the saved assistance on the new exercise.
        if (!visible || !trace.installed || e.text !== last.text) return stop();
        facts.push({ kind: "reopenHelp", version });
      } else {
        facts.push({ kind: e.kind, version });
        if (e.kind === "abandon") return trace;
        visible = false;
        interrupted = true;
      }
      continue;
    }

    if (!bound(e) || e.version !== version + 1) return stop();
    const p = e.payload;
    const tutor = p.messages.at(-1);
    if (!tutor || tutor.role !== "tutor" || tutor.live || tutor.copiedFrom ||
        tutor.version !== e.version || tutor.action !== e.action) return stop();
    if (!trace.installed) {
      // The next turn names the OLD board. Only nextBoard identifies the
      // new episode, and the task still needs its own display event.
      const board = p.nextBoard;
      if (!selection || e.operationID !== selection || e.action !== "next" || p.move !== "moveOn" || p.messages.length !== 1 ||
          !board || board.id === boardId || board.kind !== "prompt" || board.instructions !== prompt ||
          tutor.text !== prompt || !target(p.nextTargets) || p.helped.length) return stop();
      boardId = board.id;
      trace.installed = { scope, taskVersion: task.version, prompt, boardId };
      facts.push({ kind: "install", version: e.version });
    } else {
      if (!visible || (helped && !p.assistanceBefore.includes(criterionID))) return stop();
      if (e.action === "answer") {
        const [answer] = p.messages;
        if (p.messages.length !== 2 || answer?.role !== "student" || answer.live || answer.copiedFrom ||
            answer.action !== "answer" || answer.version !== e.version || !answer.text.trim() ||
            (e.corrects !== undefined && !submissions.has(e.corrects))) return stop();
        submissions.add(e.version);
        facts.push({ kind: "submission", version: e.version, promptVersion, messageIndex: 0,
          recordedHelpBefore: p.assistanceBefore.includes(criterionID),
          ...(e.corrects !== undefined && { corrects: e.corrects }) });
        // A reply may move on immediately. Keep the answer on the
        // outgoing board and never follow a new task into the next one.
        if (p.nextBoard || p.move === "wrap" || p.move === "step") return trace;
      } else if (p.nextBoard) {
        return stop();
      } else if (e.action === "challenge") {
        const d = p.disputed;
        if (!d || d.criterionID !== criterionID || d.targetSessionID || d.part ||
            !submissions.has(d.version) || disputed.has(d.version)) return stop();
        disputed.add(d.version);
        facts.push({ kind: "dispute", version: e.version, concerns: d.version });
      } else if (!["hint", "explain"].includes(e.action) || !target(p.helped)) return stop();
      helped ||= p.assistanceBefore.includes(criterionID);
      if (p.helped.includes(criterionID)) {
        facts.push({ kind: "helpSaved", version: e.version });
        helped = true;
      }
    }
    version = promptVersion = e.version;
    text = tutor.text;
    visible = false;
  }
  return trace;
}
