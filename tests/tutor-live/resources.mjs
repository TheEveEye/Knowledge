// Optional two-visit course for the isolated rehearsal. The caller supplies
// authored teaching material, never prior learner turns or competency data.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import * as t from "../../packages/backend/dist/schema.js";
import { hash, ownedSubject } from "../../packages/backend/dist/core.js";
import { writeRevision } from "../../packages/backend/dist/library.js";
import { interpretMaterial } from "../../packages/backend/dist/material-reading.js";
import { resolveLessonSources } from "../../packages/backend/dist/lesson-sources.js";
import { publishResources, resourceEdition, subjectStudy } from "../../packages/backend/dist/study-resources.js";
import { topicStep, tutorCatalog } from "../../packages/backend/dist/tutor-catalog.js";
import { newCapture } from "../../packages/backend/dist/tutor-diagnostics.js";
import { newLesson, tutorStartSchema } from "../../packages/backend/dist/tutor-lesson.js";
import { pinLivePurpose } from "../../packages/backend/dist/tutor-live-notes.js";
import { practiceAnswerHidden, readTutorMaterial } from "../../packages/backend/dist/tutor-material.js";
import { practiceExample } from "../../packages/backend/dist/tutor-opening.js";
import { currentFindings } from "../../packages/backend/dist/tutor-proficiency.js";
import { attempts } from "../../packages/backend/dist/tutor-progress.js";
import { pinResources, resourceMode } from "../../packages/backend/dist/tutor-resources.js";
import { startGuidedTopic } from "../../packages/backend/dist/tutor-topic-guide.js";

// Neither the first Study edition nor any serialized fixture may reveal a
// held-out exercise. Publish it only when the caller starts the next visit.
const heldOut = new WeakMap();
function authoredDraft(opening, resource, transfer = false) {
  const { explanation, contrast, connection, insufficient = "", application, openingAnswer } = resource;
  const guide = { explanation, contrast, connection, insufficient };
  const task = (role, { prompt, answer }) => ({ role, prompt, answer, indices: [0], representations: ["prompt"] });
  return {
    origin: "authored", ...guide, alternatives: "", workedSteps: [], guides: [{ ...guide, index: 0 }],
    tasks: [task("opening", { prompt: opening, answer: openingAnswer }), task("application", application),
      ...(transfer ? [task("application", resource.transfer)] : [])],
  };
}

// Use a real library revision so the course, objective proof, Study edition
// and cited reading are bound exactly as they are for a saved import.
export async function publishCourse(tx, owner, concept, goal, group, resource) {
  const { userId, subjectId } = owner;
  const { explanation, contrast, connection, application, openingAnswer, warning, transfer } = resource;
  const outcome = resource.outcome ?? goal.title;
  const opening = goal.openingActivity.prompt;
  const cases = transfer ? [application, transfer] : [application];
  const prompts = [opening, ...cases.map(c => c.prompt)];
  assert.equal(new Set(prompts.map(p => p.trim().toLowerCase())).size, prompts.length, "Use distinct cases");
  for (const { prompt } of cases) {
    const teaching = { outcome, explanation, misconception: contrast, connection,
      criterionIndices: [0], application: prompt, evaluation: "" };
    assert.deepEqual(readTutorMaterial(teaching, goal), teaching, "The teaching guide must pass the normal Tutor checks");
  }
  const visible = [goal.title, goal.teachingIntent, outcome, opening, application.prompt, explanation, contrast,
    connection, resource.insufficient ?? "", warning ?? "", resource.courseTitle ?? "", ...goal.criteria[0].evidence.map(e => e.quote)];
  if (transfer) {
    assert.ok(!visible.some(s => s.toLowerCase().includes(transfer.prompt.trim().toLowerCase())),
      "Keep the transfer question out of the first visit");
    visible.push(transfer.prompt);
  }
  for (const key of [openingAnswer, ...cases.map(c => c.answer)]) {
    assert.ok(practiceAnswerHidden(key, ...visible), "Keep marking keys out of the public prompts and course material");
  }
  const subject = await ownedSubject(tx, userId, subjectId, true);
  await tx.insert(t.revisions).values({ ...owner, id: subject.revisionId, operationId: randomUUID(),
    origin: "baseline", title: "Created subject", summary: "Created subject", manifest: {}, changes: [] });
  const { sourceID, segmentID, quote } = goal.criteria[0].evidence[0];
  const [reading] = interpretMaterial(sourceID, [{ id: segmentID, text: quote, page: null, section: null }]);
  assert.ok(reading?.selected && reading.parts[0].visibility === "open", "Expected an open source reading");
  // The caveat qualifies the whole reading. The cited quotation itself
  // must still be a complete, unambiguous witness for this criterion.
  if (warning) reading.issue = warning;
  reading.links.push({ relation: "illustrates", origin: "source", targetID: concept.id });
  const record = (kind, id, fields) => ({ kind, id, subjectID: subjectId, fields,
    isRetired: false, redirectID: null, protectedFields: [] });
  const topic = record("topic", randomUUID(), { name: resource.courseTitle ?? goal.title, parentID: null, sortOrder: 0 });
  const placement = record("placement", randomUUID(), { topicID: topic.id, conceptID: concept.id, isLocked: false });
  const material = record("material", reading.id, { ...reading, sourceID });
  await writeRevision(tx, userId, subject, randomUUID(), [], [topic, concept, placement, material], "import", "Course reading");
  // writeRevision created the pending group. Install the authored objective
  // and its checked exercises without running any design or review models.
  await tx.update(t.objectiveGroups).set(group).where(and(eq(t.objectiveGroups.userId, userId),
    eq(t.objectiveGroups.subjectId, subjectId), eq(t.objectiveGroups.conceptId, concept.id)));
  await publishResources(tx, owner, new Map([[goal, authoredDraft(opening, resource)]]));
}

export async function startCourse(db, fixture, settings, lesson, resource) {
  const first = await openTask(db, fixture, settings, lesson.prompt, resource.outcome ?? lesson.title);
  if (resource.transfer) heldOut.set(first, authoredDraft(lesson.prompt, resource, true));
  return first;
}

// Open the specified public Study task. Source eligibility, visibility,
// prior exposure and aid selection still go through the ordinary readers.
async function openTask(db, fixture, settings, prompt, outcome, previous) {
  const { userId, subjectId, sessionId } = fixture;
  const input = tutorStartSchema.parse({ ...settings, guidedTopic: true });
  const { objectives: [goal] } = await tutorCatalog(db, userId, subjectId, { ...input, query: "" }, "selected");
  assert.ok(goal, "The selected course goal must have a current proof");
  const { revisionID, resources } = await subjectStudy(db, userId, subjectId, goal.conceptID);
  const pinned = resources.find(r => r.objectiveID === goal.id && r.objectiveVersion === goal.version);
  assert.ok(pinned && (!previous || pinned.version === previous.edition), "The pinned Study edition changed");
  const transfer = heldOut.get(previous);
  if (previous) assert.ok(transfer, "Pass the original fixture with its held-out transfer task");
  const owner = { userId, subjectId };
  const edition = transfer ? resourceEdition(owner, revisionID, goal, transfer).resource : pinned;
  const role = previous ? "application" : "opening";
  const task = edition.tasks.find(t => t.role === role && t.prompt === prompt);
  assert.ok(task, "The requested exercise must match the published " + role + " task");
  if (transfer) assert.ok(!pinned.tasks.some(t => t.prompt === task.prompt), "Use the held-out transfer task");
  const focus = goal.criteria[0];
  assert.deepEqual(task.criterionIDs, [focus.id]);
  const reply = { ...practiceExample(goal, { focus, prompt: task.prompt }), move: "stay", supplemental: !!previous };
  const state = newLesson(input, goal, reply);
  await db.transaction(async tx => {
    if (transfer) await publishResources(tx, owner, new Map([[goal, transfer]]));
    const guide = await startGuidedTopic(tx, userId, subjectId, input, goal);
    assert.ok(guide.topicID && guide.seedConceptID === goal.conceptID);
    state.guide = { ...guide, startTopic: goal.title, outcome };
    state.topicTrail = [topicStep(goal)];
    state.settings = { ...state.settings, topicID: guide.topicID, conceptID: null };
    const prior = await attempts(tx, userId, { subjectID: subjectId, sourceIDs: [], objective: goal });
    const known = currentFindings(prior.filter(a => a.origin !== "conversation"));
    if (!known.some(a => a.criterionID === focus.id && a.result === "met")) state.introducePrerequisite = true;
    await pinResources(tx, userId, subjectId, state, resourceMode(state.settings.voiceVersion));
    assert.equal(state.resources?.edition, edition.version);
    assert.ok(state.resources.aids.some(a => a.criterionID === focus.id && a.origin === "study"));
    const practice = previous ? task : edition.tasks.find(t => t.role === "application");
    assert.ok(state.resources.examples.some(e => e.origin === "study" && e.version === practice.version),
      "The practice question must qualify as a fresh spoken Study case");
    const { pin } = await resolveLessonSources(tx, userId, subjectId, goal, [], undefined, state.current.targetCriterionIDs);
    assert.equal(pin.proof, hash(goal));
    assert.equal(pin.items.length, 1, "The cited reading must be pinned for Live");
    state.sourcePin = pin;
    pinLivePurpose(state);
    const identity = { userId, subjectId, objectiveId: goal.id, objectiveVersion: goal.version, version: 1 };
    await tx.insert(t.tutorSessions).values({ ...identity, id: sessionId, ...newCapture(), state });
    await tx.insert(t.tutorTurns).values({ ...identity, sessionId, boardId: state.current.board.id, action: "start",
      payload: { settings: state.settings, messages: state.history, board: state.current.board, work: state.current.work, helped: [] } });
  });
  return { ...fixture, objectiveID: goal.id, objectiveVersion: goal.version, criterionID: focus.id, edition: edition.version, taskVersion: task.version };
}

export async function nextLesson(db, fixture, lesson) {
  const { userId, subjectId, sessionId } = fixture;
  // Carry only the course scope and selection across visits. Read actual
  // attempts through the progress service, never copy a learner transcript.
  const state = t.tutorSessions.state;
  const [previous] = await db.select({ settings: sql`${state}->'settings'`, selection: sql`${state}->'selection'`,
    objective: sql`${state}->'objective'`, guide: sql`${state}->'guide'`, edition: sql`${state}#>>'{resources,edition}'` })
    .from(t.tutorSessions)
    .where(and(eq(t.tutorSessions.userId, userId), eq(t.tutorSessions.subjectId, subjectId), eq(t.tutorSessions.id, sessionId)));
  assert.ok(previous?.edition && previous.edition === fixture.edition);
  const { settings, selection, objective, guide } = previous;
  assert.equal(lesson.title, objective.title);
  assert.equal(lesson.meaning, objective.criteria[0].meaning);
  assert.equal(lesson.quote, objective.criteria[0].evidence[0].quote);
  return openTask(db, { ...fixture, sessionId: randomUUID() }, { ...settings, selection, diagnostics: true,
    operationID: randomUUID(), conceptID: guide.seedConceptID, objectiveID: objective.id },
    lesson.prompt, guide.outcome, fixture);
}
