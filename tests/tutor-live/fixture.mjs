import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import * as t from "../../packages/backend/dist/schema.js";
import { hash } from "../../packages/backend/dist/core.js";
import { CredentialVault } from "../../packages/backend/dist/ai.js";
import { objectivePolicy, objectiveInputs, sourceKey } from "../../packages/backend/dist/objectives-design.js";
import { tutorCatalog } from "../../packages/backend/dist/tutor-catalog.js";
import { newLesson, problemOpening } from "../../packages/backend/dist/tutor-lesson.js";
import { newCapture } from "../../packages/backend/dist/tutor-diagnostics.js";

export const motion = {
  title: "Direction of motion",
  quote: "A cart moving right has a positive velocity if the chosen positive direction is right.",
  meaning: "Relate the sign of velocity to a chosen axis.",
  prompt: "Two carts A and B move toward each other on a straight track. Which way does each cart move?",
  request: "Can you draw a diagram of the two carts on my notebook?",
  followUp: "Which arrow is pointing to the right?",
  fallback: "The drawing is unavailable. Which cart moves to the right?",
  answer: "Cart A moves right, because it is approaching cart B.",
};
export const letter = {
  title: "Following a narrative",
  quote: "The person who passes on a letter can be different from its author.",
  meaning: "Use the sequence of events to distinguish a writer from a messenger.",
  prompt: "Mira writes a letter to Joel. Joel passes it to Sam. Who wrote the letter?",
  request: "Can you draw a diagram of the letter's journey on my notebook?",
  followUp: "Which person received the letter and then passed it on?",
  answer: "Joel received it from Mira and passed it on to Sam.",
};

export async function makeFixture(app, db, lesson, { email = "rehearsal@example.test", remoteAddress, resource } = {}) {
  const course = resource && await import("./resources.mjs");
  const password = randomBytes(22).toString("hex");
  const signup = await app.inject({ method: "POST", url: "/api/auth/sign-up/email", remoteAddress,
    headers: { origin: process.env.AUTH_BASE_URL }, payload: { email, password, name: "Rehearsal" } });
  assert.equal(signup.statusCode, 200, "Failed to create a disposable test account");
  const [{ id: userId }] = await db.update(t.user).set({ emailVerified: true })
    .where(eq(t.user.email, email)).returning({ id: t.user.id });
  const subjectId = randomUUID(), sessionId = randomUUID(), connectionID = randomUUID();
  const conceptID = randomUUID(), sourceID = randomUUID(), segmentID = "segment-1";
  const { title, quote, meaning, prompt } = lesson;
  const evidence = [{ sourceID, segmentID, quote }];
  const concept = { id: conceptID, subjectID: subjectId, kind: "concept", isRetired: false, protectedFields: [],
    fields: { name: title, explanation: quote, aliases: [], evidence } };
  const criterion = { id: hash(meaning), meaning, evidence };
  const goal = {
    id: hash(title), version: hash(quote), title, dimension: "application", teachingIntent: criterion.meaning,
    demonstrationForms: ["explain"], criteria: [criterion], conceptID, conceptIDs: [conceptID],
    materialIDs: [conceptID], prerequisiteConceptIDs: [],
    ...(course && { openingActivity: { kind: "prompt", prompt, criterionIndices: [0], labels: [], points: [] } }),
  };
  const [{ parts: [part] }] = objectiveInputs([conceptID], [concept], new Map([[sourceKey(sourceID, segmentID), quote]]), new Map());
  assert.ok(part, "The synthetic concept must support an objective");
  const { signature, units, bindings } = part;
  const owner = { userId, subjectId };
  const selection = { funding: "chatgpt", connectionID, model: "fixture", reasoning: "automatic" };
  const scope = { topicID: null, conceptID, sourceIDs: [], objectiveID: goal.id };
  const settings = { ...scope, selection, operationID: randomUUID(), mode: "topic", question: "", gapCriterionID: null,
    voiceVersion: "0.2.3", practice: "adaptive", feedback: "supportive", scope: "required",
    curveControls: true, activityControls: true, workspaceControls: true, diagnostics: true };
  await db.transaction(async tx => {
    await tx.insert(t.subjects).values({ userId, id: subjectId, name: title, normalizedName: title.toLowerCase(), version: 1, revisionId: randomUUID() });
    await tx.insert(t.sources).values({ ...owner, id: sourceID, title, kind: "text", storageKey: randomUUID(),
      digest: hash(quote), byteCount: Buffer.byteLength(quote), status: "ready" });
    await tx.insert(t.passages).values({ ...owner, sourceId: sourceID, id: segmentID, ordinal: 0, text: quote });
    const group = { status: "ready", signature,
      data: { policy: objectivePolicy, parts: [{ signature, units, bindings, unresolved: [], objectives: [goal] }] } };
    if (course) await course.publishCourse(tx, owner, concept, goal, group, resource);
    else {
      await tx.insert(t.entities).values({ ...owner, id: conceptID, kind: "concept", record: concept });
      await tx.insert(t.objectiveGroups).values({ ...owner, conceptId: conceptID, ...group });
    }
    await tx.insert(t.aiConnections).values({ userId, id: connectionID, label: "Local script", clientId: "test",
      providerSubject: "fixture", credentials: new CredentialVault().seal({ accessToken: "fixture",
        expiresAt: Date.now() + 3600000 }, userId + ":" + connectionID) });
  });
  if (course) return course.startCourse(db, { email, password, userId, subjectId, sessionId }, settings, lesson, resource);
  const catalog = await tutorCatalog(db, userId, subjectId, { ...scope, query: "" }, "selected");
  assert.deepEqual(catalog.objectives, [goal], "The regular Tutor catalog must accept the proof");
  // Start with a prepared task, before the first Live handshake. No course design call.
  const reply = problemOpening(goal, false, null);
  Object.assign(reply.board, { title, instructions: prompt });
  Object.assign(reply, { text: prompt, targetCriterionIDs: [criterion.id] });
  const state = newLesson(settings, goal, reply);
  await db.insert(t.tutorSessions).values({ ...owner, id: sessionId, ...newCapture(),
    objectiveId: goal.id, objectiveVersion: goal.version, state });
  await db.insert(t.tutorTurns).values({ ...owner, sessionId, version: 1, objectiveId: goal.id, objectiveVersion: goal.version,
    boardId: reply.board.id, action: "start", payload: { board: reply.board, settings: state.settings, messages: state.history } });
  return { email, password, userId, subjectId, sessionId };
}
