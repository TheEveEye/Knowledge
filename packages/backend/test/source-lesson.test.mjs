import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { TutorService } from "../dist/tutor.js";
import { tutorLiveSession } from "../dist/tutor-live.js";
import { tutorCatalogSchema, tutorStartSchema, tutorTurnSchema } from "../dist/tutor-lesson.js";
import { materialCatalog } from "../dist/material-catalog.js";
import { entities, sources, subjects, tutorRecordings, tutorSessions, tutorTurns } from "../dist/schema.js";

const owner = randomUUID(), subject = randomUUID(), sourceID = randomUUID();
const signal = new AbortController().signal;
const focus = { topicID: null, conceptID: null, objectiveID: null, sourceIDs: [] };
const start = reading => ({ ...focus, reading, mode: "topic", gapCriterionID: null, question: "", operationID: randomUUID(),
  voiceVersion: "0.2.3", activityControls: true, workspaceControls: true,
  selection: { funding: "chatgpt", connectionID: randomUUID(), model: "test", reasoning: "automatic" },
  scope: "required", practice: "adaptive", feedback: "supportive" });

test("direct focus requires an exact material choice and excludes filters and guided launches", () => {
  const reading = { id: randomUUID(), version: "a".repeat(64) };
  const input = start(reading);
  assert.deepEqual(tutorStartSchema.parse(input), input);
  const catalog = { ...focus, reading, query: "" };
  assert.deepEqual(tutorCatalogSchema.parse(catalog), catalog);
  for (const change of [{ reading: { ...reading, version: "x" } }, { reading: { ...reading, segmentID: "x" } },
    { reading: { ...reading, id: "x" } }, { topicID: reading.id }, { conceptID: reading.id },
    { sourceIDs: [reading.id] }, { objectiveID: reading.version }]) {
    assert.equal(tutorStartSchema.safeParse({ ...input, ...change }).success, false);
    assert.equal(tutorCatalogSchema.safeParse({ ...catalog, ...change }).success, false);
  }
  for (const change of [{ question: "x" }, { guidedTopic: true }, { continueFrom: reading.id },
    { gapCriterionID: reading.version }, { mode: "problem" }, { mode: "gaps" }, { askByVoice: true }]) {
    assert.equal(tutorStartSchema.safeParse({ ...input, ...change }).success, false);
  }
});

// Keep the SQL boundary and provider offline. The service must not consult
// the curriculum or a review queue to open, resume or teach this section.
async function fixture(role = "question", text = "Which planet has a shorter year?", edit = () => {}) {
  const id = randomUUID();
  const part = { sourceID, segmentID: "s", role, visibility: "open", text, page: 5 };
  const fields = { id, sourceID, role, title: "CANARY", links: [], protectedFields: [], issue: null, order: 0,
    selected: true, structure: 2, collection: null, author: null, parts: [part,
      { ...part, role: "solution", segmentID: "a", visibility: "answer", text: "CANARY" },
      { ...part, role: "work", segmentID: "w", visibility: "private", text: "CANARY" }] };
  edit(fields);
  const turns = [], voices = [], requests = [], sessions = [];
  const db = {
    transaction: f => f(db),
    select: () => ({ from: table => ({ where: () => {
      if (table === sources) return { orderBy: () => [{ id: sourceID, kind: "text" }] };
      if (table === entities) return [{ record: { id, kind: "material", isRetired: false, fields } }];
      const rows = table === subjects ? [{ id: subject, revisionId: "revision" }]
        : table === tutorSessions ? [...sessions] : table === tutorRecordings ? [] : assert.fail("unexpected table");
      return Object.assign(rows, { for: () => rows, orderBy: () => ({ limit: () =>
        rows.map(row => ({ id: row.id, reading: row.state.settings.reading })) }) });
    } }) }),
    insert: table => ({ values: row => {
      if (table === tutorTurns) return turns.push(row);
      assert.equal(table, tutorSessions);
      sessions.push({ ...row, createdAt: new Date(), finished: false });
      return { returning: () => sessions };
    } }),
    update: table => ({ set: patch => ({ where: () => {
      assert.equal(table, tutorSessions);
      Object.assign(sessions[0], patch);
    } }) }),
  };
  const ai = {
    vault: { seal: () => "sealed" },
    createTutorVoiceSession: async (_user, _sdp, context) => {
      voices.push(tutorLiveSession(context));
      return { sessionID: "peer" };
    },
    respond: async (user, selection, kind, instructions, messages) => {
      const input = JSON.parse(messages[0].content);
      requests.push({ user, selection, kind, instructions, input });
      const text = input.action === "next" ? "What if the orbital radius doubles?" : "How do you expect distance to affect the period?";
      return { text: JSON.stringify({ text, supplemental: true }) };
    },
  };
  const service = new TutorService(db, ai);
  // Bypass only the advisory lock and operation lease.
  service.run = async (_user, _subject, _operation, _request, active, prepare) => (await prepare(active))(db);
  const { summaries: [item] } = await materialCatalog(db, owner, subject, true);
  const input = start({ id, version: item.version });
  const catalog = () => service.catalog(owner, subject, { ...focus, query: "", reading: input.reading });
  const open = () => service.start(owner, subject, tutorStartSchema.parse(input), signal);
  const view = () => service.presentation(owner, sessions[0].id);
  const voice = (greet, plan) => service.voice(owner, sessions[0].id, sessions[0].version, "sdp",
    signal, greet, true, 4, plan, false, !greet);
  const turn = (action, message = "") => {
    const { id, version, state: { current } } = sessions[0];
    return service.turn(owner, id, tutorTurnSchema.parse({ operationID: randomUUID(), expectedVersion: version,
      action, message, boardID: current.board.id, work: current.work }), signal);
  };
  return { open, view, catalog, voice, turn, input, turns, voices, requests, sessions, part };
}

test("ungraded start, local Live plan, typed check, new task and reconnect share one approved edition", async () => {
  const f = await fixture();
  await f.open();
  const view = await f.view();
  assert.deepEqual(view.settings.reading, f.input.reading);
  assert.deepEqual(view.objective.reading, f.input.reading);
  assert.deepEqual(view.objective.conceptIDs, []);
  assert.deepEqual(view.objective.criteria, []);
  assert.equal(view.board.instructions, f.part.text);
  assert.equal(view.proficiency, null);
  assert.equal(view.nextGoal, null);
  assert.equal(view.liveGoal, null);
  assert.equal(view.naturalVoice, true);
  assert.equal(view.livePlan.transition, null);
  assert.equal(f.requests.length, 0);
  const recent = await f.catalog();
  assert.deepEqual(recent.sessions[0].reading, f.input.reading);
  assert.deepEqual(recent.objectives, []);
  assert.deepEqual(recent.gaps, []);
  assert.deepEqual(recent.pendingConceptIDs, []);
  assert.equal((await f.voice(true, "local")).reusedPlan, true);
  assert.match(f.voices[0].instructions, /ungraded/u);
  assert.ok(JSON.stringify(f.voices[0].input).includes(f.part.text));
  await f.turn("answer", "I think it depends on distance.");
  await f.turn("next");
  assert.equal(f.requests[0].selection.connectionID, f.input.selection.connectionID);
  assert.equal(f.requests[0].selection.funding, f.input.selection.funding);
  assert.equal(f.requests[0].input.courseSources.readings[0].parts[0].text, f.part.text);
  assert.equal(f.requests[1].input.history.at(-2).text, "I think it depends on distance.");
  assert.deepEqual(f.turns[1].observations, []);
  assert.equal(f.turns[1].payload.recognition, null);
  const next = await f.view();
  assert.notEqual(next.board.id, view.board.id);
  assert.match(next.board.instructions, /radius/u);
  await f.voice(false, "focused");
  assert.match(JSON.stringify(f.voices[1].input), /orbital radius/u);
  assert.doesNotMatch(JSON.stringify([view, f.sessions, f.turns, f.voices, f.requests]), /CANARY/u);
  await f.turn("finish");
  assert.equal((await f.view()).nextPractice, null);
});

test("replaced source and altered pin block start, resume and further provider calls", async () => {
  const f = await fixture();
  await f.open();
  const pin = f.sessions[0].state.sourcePin;
  const items = pin.items;
  pin.items = [];
  const stale = { code: "TUTOR_STALE", statusCode: 409 };
  await assert.rejects(f.view(), stale);
  pin.items = items;
  f.part.text = "A revised section";
  for (const action of [f.open, f.view, f.catalog, () => f.voice(false), () => f.turn("hint")]) await assert.rejects(action(), stale);
  assert.deepEqual(f.voices, []);
  assert.deepEqual(f.requests, []);
});

test("notes invite an explanation and a worked result stays out of the opening", async () => {
  const note = await fixture("reading", "Resistance increases as the wire gets longer.");
  await note.open();
  const task = (await note.view()).board.instructions;
  assert.ok(task.includes(note.part.text));
  assert.match(task, /example/u);
  const example = await fixture("example", "The worked result is 12345.");
  await example.open();
  const view = await example.view();
  assert.doesNotMatch(JSON.stringify(view), /result is 12345/u);
  assert.match(view.board.instructions, /step/u);
});

test("approved conditions and attribution stay intact, uncertain claims are checked first", async () => {
  const given = await fixture("question", "Find the average speed.", fields => {
    fields.parts.unshift({ ...fields.parts[0], segmentID: "g", role: "context", text: "CANARY",
      correction: "A train covers 10 km in 5 minutes.", reading: { role: "given", method: "text", parentID: null } });
  });
  await given.open();
  const view = await given.view();
  assert.match(view.board.instructions, /Your correction.*10 km in 5 minutes.\nFind the average speed/u);
  assert.doesNotMatch(JSON.stringify(view), /CANARY/u);
  const uncertain = await fixture("reading", "The rate is 500 units.", fields => {
    fields.parts[0].concern = "CANARY";
  });
  await uncertain.open();
  const unclear = await uncertain.view();
  assert.match(unclear.board.instructions, /check against the original/u);
  assert.doesNotMatch(JSON.stringify(unclear), /500 units|CANARY/u);
  const long = await fixture("question", "condition ".repeat(100) + "unless 5.");
  await long.open();
  assert.doesNotMatch((await long.view()).board.instructions, /condition/u);
});

test("the default voice policy and API-funded typed help keep the reading and style", async () => {
  const f = await fixture();
  delete f.input.voiceVersion;
  f.input.selection = { ...f.input.selection, funding: "api", connectionID: null };
  await f.open();
  const view = await f.view();
  assert.equal(view.settings.voiceVersion, "c21");
  assert.match(view.livePlan.focus, /required/u);
  await f.voice(true, "focused");
  assert.match(f.voices[0].instructions, /ungraded/u);
  await f.turn("hint");
  assert.equal(f.requests[0].selection.funding, "api");
  assert.equal(f.requests[0].selection.connectionID, null);
  assert.match(f.requests[0].instructions, /Stay within required material/u);
  assert.equal(f.requests[0].input.action, "hint");
});

test("long passage and data openings point to an intact sentence or specific columns", async () => {
  const passage = await fixture("reading", "Every mineral has a crystal structure. " + "Some crystals are microscopic. ".repeat(12));
  await passage.open();
  const task = (await passage.view()).board.instructions;
  assert.match(task, /Every mineral has a crystal structure[.]/u);
  assert.doesNotMatch(task, /microscop/u);
  const table = await fixture("table", "Mass | Speed", fields => {
    fields.parts[0].reading = { method: "text", role: "table", cells: ["Mass", "Speed"], parentID: null };
  });
  await table.open();
  assert.match((await table.view()).board.instructions, /Mass.*Speed/u);
});
