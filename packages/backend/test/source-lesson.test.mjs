import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { CredentialVault } from "../dist/ai.js";
import { TutorService } from "../dist/tutor.js";
import { readingOpening } from "../dist/source-lesson.js";
import { liveEventSchema } from "../dist/tutor-live-history.js";
import { tutorLiveSession } from "../dist/tutor-live.js";
import { tutorCatalogSchema, tutorStartSchema, tutorTurnSchema } from "../dist/tutor-lesson.js";
import { materialCatalog } from "../dist/material-catalog.js";
import { entities, operations, practiceSessions, sources, subjects, tutorRecordings, tutorSessions, tutorTurns } from "../dist/schema.js";

delete process.env.AI_ENCRYPTION_KEY_FILE;
process.env.AI_ENCRYPTION_KEY = randomBytes(32).toString("hex");
const owner = randomUUID(), subject = randomUUID(), sourceID = randomUUID();
const signal = new AbortController().signal;
const focus = { topicID: null, conceptID: null, objectiveID: null, sourceIDs: [] };
const start = reading => ({ ...focus, reading, mode: "topic", gapCriterionID: null, question: "", operationID: randomUUID(),
  voiceVersion: "0.2.3", activityControls: true, workspaceControls: true,
  selection: { funding: "chatgpt", connectionID: randomUUID(), model: "test", reasoning: "automatic" },
  scope: "required", practice: "adaptive", feedback: "supportive" });

test("a skill from a file names one exact goal, without switching into a reading or a topic sequence", () => {
  const { reading: _, ...base } = start();
  const input = { ...base, objectiveID: "a".repeat(64),
    skill: { id: randomUUID(), version: "b".repeat(64), objectiveVersion: "c".repeat(64) } };
  assert.deepEqual(tutorStartSchema.parse(input), input);
  for (const change of [{ objectiveID: null }, { skill: { id: input.skill.id, version: input.skill.version } },
    { topicID: randomUUID() }, { conceptID: randomUUID() }, { guidedTopic: true }, { continueFrom: randomUUID() },
    { sourceIDs: [sourceID] }, { mode: "problem" }, { mode: "gaps" }, { gapCriterionID: "d".repeat(64) },
    { reading: { id: input.skill.id, version: input.skill.version } }, { question: "Can I change this?" }]) {
    assert.equal(tutorStartSchema.safeParse({ ...input, ...change }).success, false, JSON.stringify(change));
  }
});

test("direct focus requires an exact material choice and excludes filters and guided launches", () => {
  const reading = { id: randomUUID(), version: "a".repeat(64) };
  const input = start(reading);
  assert.deepEqual(tutorStartSchema.parse(input), input);
  const catalog = { ...focus, reading, query: "" };
  assert.deepEqual(tutorCatalogSchema.parse(catalog), catalog);
  assert.equal(tutorCatalogSchema.parse({ ...catalog, previewReading:true }).previewReading,true);
  assert.equal(tutorCatalogSchema.safeParse({ ...focus, query:"", previewReading:true }).success,false);
  assert.equal(tutorStartSchema.safeParse({ ...input, reading:undefined, readingVersion:"a".repeat(64) }).success,false);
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
  const linked = [];
  edit(fields, linked);
  const turns = [], voices = [], requests = [], sessions = [];
  const head = { id: subject, revisionId: "revision", archived: false, catalogs: 0 };
  const db = {
    execute: async () => {},
    transaction: f => f(db),
    select: () => ({ from: table => ({
      innerJoin: () => ({ where: () => ({ as: () => {}, orderBy: () => ({ limit: () => [] }) }) }),
      where: () => {
        if (table === operations) return [];
        if (table === tutorTurns || table === practiceSessions) return { orderBy: () => ({ limit: () => [] }) };
        if (table === sources) {
          const ready = head.archived ? [] : [{ id: sourceID, kind: "text" }];
          return Object.assign(ready, { orderBy() { head.catalogs++; return ready; } });
        }
        if (table === entities) return [fields, ...linked].map(item => ({ record: { id: item.id, kind: "material", isRetired: false, fields: item } }));
        const rows = table === subjects ? [head]
          : table === tutorSessions ? [...sessions] : table === tutorRecordings ? [] : assert.fail("unexpected table");
        return Object.assign(rows, { for: () => rows, orderBy: () => ({ limit: () =>
          rows.map(row => ({ id: row.id, reading: row.state.settings.reading, title: row.state.objective.title,
            readingGoal: row.state.objective, readingPin: row.state.sourcePin, objectiveID: row.objectiveId,
            objectiveVersion: row.objectiveVersion })) }) });
      } }) }),
    insert: table => ({ values: row => {
      if (table === operations) return;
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
  const admission = {};
  const ai = {
    vault: new CredentialVault(),
    createTutorVoiceSession: async (_user, _sdp, context, _signal, _dcid, _options, beforeSend) => {
      admission.wait?.();
      await beforeSend?.();
      voices.push(tutorLiveSession(context));
      return { sessionID: "peer" };
    },
    respond: async (user, selection, kind, instructions, messages, _schema, _signal, _background, _delta, _tools, beforeSend) => {
      admission.wait?.();
      await beforeSend?.();
      const input = JSON.parse(messages[0].content);
      requests.push({ user, selection, kind, instructions, input });
      if (admission.rejectFirst && requests.length === 1) return { text: "{}" };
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
  const preview = () => service.catalog(owner,subject,{ ...focus, query:"", reading:input.reading, previewReading:true });
  const open = () => service.start(owner, subject, tutorStartSchema.parse(input), signal);
  const view = () => service.presentation(owner, sessions[0].id);
  const readings = options => service.readings(owner, sessions[0].id, options);
  let receiptToken;
  const voice = async (greet, plan) => {
    const result = await service.voice(owner, sessions[0].id, sessions[0].version, "sdp",
      signal, greet, true, 4, plan, false, !greet);
    receiptToken = result.receiptToken;
    return result;
  };
  const streamID = randomUUID();
  const phrase = (text, changes = {}) => {
    const { id, version, state: { current } } = sessions[0];
    return service.recordSpeech(owner, id, liveEventSchema.parse({ operationID: randomUUID(), expectedVersion: version,
      receiptToken, phraseID: randomUUID(), streamID, role: "student", origin: "typed",
      text, revision: 1, startMs: 2000 * version, endMs: 2000 * version + 1000, boardID: current.board.id,
      promptVersion: 1, uncertain: false, visual: false, liveAssistance: false, ...changes }));
  };
  const general = () => service.catalog(owner, subject, { ...focus, query: "" });
  const progress = () => service.speechProgress(owner, sessions[0].id);
  const turn = (action, message = "", extra = {}) => {
    const { id, version, state: { current } } = sessions[0];
    return service.turn(owner, id, tutorTurnSchema.parse({ operationID: randomUUID(), expectedVersion: version,
      action, message, boardID: current.board.id, work: current.work, ...extra }), signal);
  };
  return { open, view, readings, catalog, preview, general, voice, turn, phrase, progress, head, input, turns, voices, requests, sessions, part, item, admission };
}

test("study previews prefer a question to its drawing labels and omit worked calculations", async () => {
  const setup = f => {
    const [part] = f.parts;
    part.reading = { method: "vision", role: "figure", parentID: null };
    f.parts.splice(1, 0,
      { ...part, role: "reading", text: "m", segmentID: "m", reading: { method: "vision", role: "body", parentID: "s" } },
      { ...part, role: "example", text: "SECRET = 42", segmentID: "t", reading: { method: "vision", role: "step", parentID: null } });
  };
  const example = await fixture("figure", "[figure]", setup);
  assert.equal(example.item.preview, undefined);
  const question = await fixture("figure", "[figure]", f => {
    setup(f);
    f.parts.push({ ...f.parts[0], segmentID: "q", role: "question", text: "What does this label represent?",
      reading: { method: "vision", role: "question", parentID: null } });
  });
  assert.equal(question.item.preview, "What does this label represent?");
});

test("ungraded start, local Live plan, typed check, new task and reconnect share one approved edition", async () => {
  const f = await fixture();
  await f.open();
  const view = await f.view();
  assert.deepEqual(view.settings.reading, f.input.reading);
  assert.deepEqual(view.objective.reading, { ...f.input.reading, kind: "question", count:1, files:1, pages:[5] });
  assert.deepEqual(view.objective.conceptIDs, []);
  assert.deepEqual(view.objective.criteria, []);
  assert.equal(view.board.instructions, f.part.text);
  assert.equal(view.canTryExample, undefined);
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
  assert.match(f.voices[0].instructions, /what changed.*why it helps/u);
  assert.match(f.voices[0].input.at(-1).content[0].text, /setup.*plain language/u);
  assert.ok(JSON.stringify(f.voices[0].input).includes(f.part.text));
  await f.turn("answer", "I think it depends on distance.");
  assert.match(f.requests[0].instructions, /what changed.*why it helps/u);
  assert.ok(!f.requests[0].instructions.includes(f.part.text));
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
  const finished = await f.view();
  assert.equal(finished.nextPractice, null);
  assert.equal(finished.goalSource, undefined);
});

test("the original task keeps its distant required premise on typed, Live and reconnect requests", async () => {
  const rate = "Use a tax rate of 10%.";
  const q = "What is the tax on $300?";
  const f = await fixture("question",q,(task,linked) => {
    const id = randomUUID();
    const parts = [rate, ...Array(9).fill("Background ".repeat(128))].map((text,index) =>
      ({ ...task.parts[0], segmentID:"c"+index, role:"reading", text }));
    linked.push({ ...task,id,role:"reading",parts,links:[] });
    task.links = [{ relation:"uses", targetID:id, origin:"inferred", segmentIDs:["c0"] }];
  });
  await f.open();
  await f.voice(true,"local");
  await f.turn("answer","I need the rate.");
  await f.voice(false,"focused");
  const text = f.requests[0].input.courseSources;
  assert.ok(text.readings[0].excerpt);
  const [book] = (await f.readings()).items;
  assert.equal(book.excerpt,true);
  assert.equal((await f.view()).objective.reading.excerpt,true);
  assert.deepEqual(book.parts.map(p => p.text),text.readings[0].parts.map(p => p.text));
  assert.equal(text.readings[0].parts[0].text,rate);
  assert.equal(text.readings[0].parts.at(-1).text,q);
  assert.equal(f.voices.length,2);
  for (const voice of f.voices) {
    const current = JSON.parse(voice.input[0].content[0].text);
    assert.deepEqual(current.courseSources,text);
  }
  assert.doesNotMatch(JSON.stringify([f.voices,f.requests]),/CANARY/);
});

test("the lesson book and both Tutor channels share the ordered, edition-checked open readings", async () => {
  const companion = randomUUID();
  let mutable;
  const f = await fixture("account","The gate opened at noon.",(m,linked) => {
    const section = (id,segmentID,role,text) => ({
      ...m, id, role, parts: [{ ...m.parts[0], segmentID, role, text }, ...m.parts.slice(1)],
    });
    mutable = section(companion,"b","account","A witness heard the bell at one.");
    const exercise = section(randomUUID(),"t","question","CANARY");
    linked.push(mutable,exercise);
    m.links = [{ relation:"compares", targetID:companion, origin:"inferred" },
      { relation:"related", targetID:exercise.id, origin:"inferred" }];
  });
  await f.open();
  const panel = await f.readings();
  const lesson = await f.view();
  assert.equal(panel.readingVersion,lesson.objective.version);
  assert.equal(lesson.objective.reading.count,2);
  assert.deepEqual(lesson.objective.reading.pages,[5]);
  assert.deepEqual(lesson.readingItems,panel.items.map(({ item: { id,version } }) => ({ id,version })));
  assert.equal(panel.version,1);
  assert.deepEqual(panel.items.map(r => [r.item.id,r.relation]),[[f.item.id,undefined],[companion,"compares"]]);
  assert.doesNotMatch(JSON.stringify(panel),/CANARY/u);
  assert.deepEqual(f.requests,[]);
  await f.turn("ask","Who reported the time?");
  await f.voice(false,"focused");
  const typed = f.requests[0].input.courseSources.readings;
  assert.deepEqual(JSON.parse(f.voices[0].input[0].content[0].text).courseSources.readings,typed);
  const text = items => items.map(r => r.parts.map(p => [p.sourceID,p.segmentID,p.text]));
  assert.deepEqual(text(panel.items),text(typed));
  mutable.parts[0].text = "A revised account.";
  await assert.rejects(f.readings(),{code:"TUTOR_STALE"});
});

test("the optional preview exposes the same book and an unseen companion change cannot enter the new lesson", async () => {
  let note;
  const f = await fixture("question","How many fares were paid?",(m,linked) => {
    note = { ...m, id:randomUUID(), order:1, role:"reference", parts:[
      { ...m.parts[0], segmentID:"fares", role:"reading", text:"Two people shared a single ticket." },
      m.parts[1],m.parts[2]
    ] };
    linked.push(note);
    m.links = [{ relation:"related", targetID:note.id, origin:"inferred" }];
  });
  assert.equal((await f.catalog()).readingPreview,undefined);
  const preview = (await f.preview()).readingPreview;
  assert.deepEqual(preview.items.map(i => i.parts.map(p => p.text)),[[f.part.text],[note.parts[0].text]]);
  assert.doesNotMatch(JSON.stringify(preview),/CANARY/u);
  f.input.readingVersion = preview.readingVersion;
  note.parts[0].text = "Three people shared a single ticket.";
  await assert.rejects(f.open(),{code:"TUTOR_STALE"});
  assert.equal(f.sessions.length,0);
  const current = (await f.preview()).readingPreview;
  assert.notEqual(current.readingVersion,preview.readingVersion);
  f.input.readingVersion = current.readingVersion;
  await f.open();
  assert.equal((await f.view()).settings.readingVersion,undefined);
  assert.deepEqual((await f.readings()).items,current.items);
  assert.deepEqual((await f.view()).objective.reading,current.scope);
  assert.equal(f.requests.length + f.voices.length,0);
});

test("one reviewed addition stays in the same lesson, with the original task, draft and complete approved passages", async () => {
  let note;
  const f = await fixture("reading","Two bells were heard at noon.",(m,linked) => {
    m.structure = 3;
    m.parts.length = 1;
    const section = (segmentID,text) => ({
      ...m, id:randomUUID(), order:linked.length+1, parts:[{ ...m.parts[0], segmentID, text }],
    });
    const first = section("first","The day was overcast.");
    linked.push(first);
    note = section("note","A clock was running five minutes fast.");
    note.parts[0].page = 9;
    linked.push(note);
    const other = section("other","CANARY");
    linked.push(other);
    m.links = [{ relation:"related", targetID:first.id, origin:"source" }];
    note.links = [{ relation:"related", targetID:other.id, origin:"source" }];
  });
  await f.open();
  const before = await f.view();
  const original = (await f.readings()).items;
  assert.equal(original.length,2);
  await f.voice(true);
  const previous = JSON.parse(f.voices[0].input[0].content[0].text).courseSources.readings;
  assert.equal(previous.length,2);
  assert.equal((await f.readings()).choices,undefined);
  const options = await f.readings({choices:"1"});
  const choice = options.choices.find(i => i.id === note.id);
  assert.ok(choice);
  assert.deepEqual(Object.keys(choice).sort(),["id","version"]);
  const show = await f.readings({preview:note.id});
  assert.equal(show.preview.parts[0].text,note.parts[0].text);
  assert.equal(show.preview.relation,"added");
  assert.doesNotMatch(JSON.stringify(show), /CANARY/u);
  const include = {draft:"My comparison",addReading:{...choice, reviewed:true}};
  assert.throws(() => f.turn("ask","Why?",include));
  assert.throws(() => f.turn("save","",{addReading:include.addReading}));
  assert.throws(() => f.turn("save","",{...include,addReading:choice}));
  assert.throws(() => f.turn("save","",{...include,addReading:{...include.addReading,segmentID:"first"}}));
  await assert.rejects(f.turn("save","",{...include,addReading:{...include.addReading,version:"0".repeat(64)}}),{code:"READING_UNAVAILABLE"});
  await f.turn("save","",include);
  assert.equal(f.requests.length,0);
  const after = await f.view(), book = await f.readings({choices:"1"});
  assert.equal(before.id,after.id);
  assert.deepEqual(after.board,before.board);
  assert.equal(after.draft,"My comparison");
  assert.notEqual(after.objective.version,before.objective.version);
  assert.deepEqual(before.objective.reading.pages,[5]);
  assert.equal(after.objective.reading.count,3);
  assert.deepEqual(after.objective.reading.pages,[5,9]);
  assert.equal(book.readingVersion,after.objective.version);
  assert.deepEqual(book.items,[...original,show.preview]);
  assert.deepEqual(book.choices,[]);
  await assert.rejects(f.turn("save","",include),{code:"READING_UNAVAILABLE"});
  f.head.revisionId = "unrelated revision";
  await f.turn("ask","Does the clock change the evidence?");
  await f.voice(false,"focused");
  const typed = f.requests[0].input.courseSources.readings;
  const resumed = JSON.parse(f.voices[1].input[0].content[0].text).courseSources.readings;
  assert.deepEqual(typed,resumed);
  assert.deepEqual(typed.slice(0,2),previous);
  assert.equal(typed.length,3);
  assert.equal(typed[2].relation,"added");
  assert.equal(typed[2].parts[0].text,note.parts[0].text);
  assert.doesNotMatch(JSON.stringify([typed,f.voices]), /CANARY/u);
  assert.equal((await f.catalog()).sessions.length,1);
  const newLesson = await f.preview();
  assert.equal(newLesson.sessions.length,1);
  assert.deepEqual(newLesson.readingPreview.items,original);
  assert.equal(newLesson.readingPreview.readingVersion,before.objective.version);
  note.parts[0].visibility = "private";
  f.head.revisionId = "protection changed";
  assert.equal((await f.catalog()).sessions.length,0);
  for (const action of [f.view, f.readings, () => f.voice(false), () => f.turn("hint")]) {
    await assert.rejects(action(),{code:"TUTOR_STALE"});
  }
  assert.equal(f.requests.length,1);
});

async function trainReading() {
  let update;
  const f = await fixture("reading","The train leaves at noon.",(m,linked) => {
    m.structure = 3;
    m.parts.length = 1;
    update = { ...m.parts[0], segmentID:"note", text:"Boarding closes ten minutes before departure." };
    linked.push({ ...m, id: randomUUID(), order: 1, parts:[update] });
  });
  return { f, update };
}

test("a voice peer must reconnect to append speech after a reading is added on another device", async () => {
  const { f } = await trainReading();
  await f.open();
  const old = await f.voice(true);
  await f.phrase("It leaves at twelve.");
  const { choices: [choice] } = await f.readings({choices:"1"});
  await f.turn("save","",{draft:"",addReading:{...choice, reviewed:true}});
  const version = f.sessions[0].version;
  const outdated = () => f.phrase("I have no other passage.",{receiptToken:old.receiptToken,role:"tutor",origin:"speech"});
  await assert.rejects(outdated(),{code:"TUTOR_LIVE_EXPIRED"});
  assert.equal(f.sessions[0].version,version);
  await f.voice(false,"focused");
  await f.phrase("When should I arrive?");
  await assert.rejects(outdated(),{code:"TUTOR_LIVE_EXPIRED"});
  assert.equal(f.sessions[0].version,version + 1);
});

test("after admission and before every dispatch Tutor rechecks even a newly added passage", async () => {
  for (const phase of ["text","voice","repair","unrelated"]) {
    const { f, update } = await trainReading();
    await f.open();
    const { choices: [choice] } = await f.readings({choices:"1"});
    await f.turn("save","",{draft:"",addReading:{...choice, reviewed:true}});
    const repair = ["repair","unrelated"].includes(phase);
    f.admission.rejectFirst = repair;
    f.admission.wait = () => {
      if (repair && !f.requests.length) return;
      f.head.revisionId = randomUUID();
      if (phase !== "unrelated") update.visibility = "private";
    };
    const result = phase === "voice" ? f.voice(false) : f.turn("ask","When must I be there?");
    if (phase === "unrelated") {
      await result;
      assert.equal(f.requests.length,2);
      assert.deepEqual(f.requests[0].input.courseSources,f.requests[1].input.courseSources);
    } else {
      await assert.rejects(result,{ code:"TUTOR_STALE" });
      assert.equal(f.requests.length,Number(repair));
      assert.equal(f.voices.length,0);
      assert.equal(f.sessions[0].version,2);
    }
  }
});

test("a confirmed spoken ending closes the reading picker before the final save", async () => {
  const { f } = await trainReading();
  await f.open();
  const { choices: [choice] } = await f.readings({choices:"1"});
  await f.voice(true);
  await f.phrase("End this session.",{origin:"speech"});
  await f.phrase("We'll stop here for today.",{role:"tutor",origin:"speech"});
  const closing = await f.view();
  assert.equal(closing.sessionArc.closeVersion,closing.version);
  assert.equal(closing.finished,false);
  const book = await f.readings({choices:"1"});
  assert.deepEqual(book.choices,[]);
  assert.equal(book.items.length,1);
  await assert.rejects(f.readings({preview:choice.id}), {code:"READING_UNAVAILABLE"});
  await assert.rejects(f.turn("save","",{draft:"",addReading:{...choice, reviewed:true}}),{code:"READING_UNAVAILABLE"});
});

test("the reading picker rejects tasks, protection, dependencies, ambiguous structure and clipped additions", async () => {
  for (const base of ["reading","question"]) {
    const f = await fixture(base,base === "reading" ? "The tide advances." : "Where will the water be?",(m,linked) => {
      m.structure = 3;
      m.parts.length = 1;
      const add = (part = {},fields = {}) => {
        const row = { ...m, ...fields, id:randomUUID(), order:1+linked.length, role:"reading",
          parts:[{ ...m.parts[0], segmentID:String(linked.length), text:"CANARY", role:"reading", ...part }] };
        linked.push(row);
        return row;
      };
      const good = add({ text:"The harbor is shallow.", reading:{role:"body",method:"layout",
        marks:"Underlines [101,200,124,200] “harbor”"} });
      add().parts.push({ ...m.parts[0], segmentID:"private", visibility:"private", role:"work" });
      add().parts.push({ ...m.parts[0], segmentID:"key", visibility:"answer", role:"solution" });
      add({role:"assignment"});
      add({role:"figure"});
      add({reading:{role:"instruction",method:"layout"}});
      add({reading:{role:"row",method:"layout",cells:["1","2"]}});
      add({reading:{role:"body",method:"layout",marks:"note"}});
      add({reading:{role:"body",method:"layout",marks:"Underlines [1,2,3,2] “not a printed word”"}});
      add({reading:{role:"body",method:"vision",marks:"Underlines [1,2,3,2]"}});
      add({}, {structure:2});
      add({correction:"CANARY"});
      add({concern:"uncertain"});
      add({text:"火".repeat(4000)});
      add({}, {links:[{relation:"uses", targetID:good.id, origin:"source"}]});
      add({segmentID:"s"});
    });
    await f.open();
    const choices = (await f.readings({choices:"1"})).choices;
    assert.equal(choices.length,base === "reading" ? 1 : 0);
    if (choices.length) {
      const { preview } = await f.readings({preview:choices[0].id});
      assert.equal(preview.parts[0].text,"The harbor is shallow.");
      assert.doesNotMatch(JSON.stringify(preview),/Underlines/);
      await f.turn("ask","End this session.");
      assert.deepEqual((await f.readings({choices:"1"})).choices,[]);
      await assert.rejects(f.readings({preview:choices[0].id}),{code:"READING_UNAVAILABLE"});
    }
  }
});

test("a comparison quotes the other account's selected claim only when present and complete", async () => {
  for (const [prefix, statement] of [[0,"Forest cover shrank."],[42,"Forest cover shrank."],[0,"More data. ".repeat(1_200)]]) {
    const f = await fixture("account","The wood was smaller.",(m,linked) => {
      const id = randomUUID(), author = "Observer's field book";
      const b = { ...m.parts[0], segmentID:"heading", text:author };
      linked.push({ ...m, id, order:1, author, parts:[b,
        ...Array.from({ length:prefix }, (_,index) => ({ ...b, segmentID:"p"+index, text:"An earlier observation. ".repeat(7) })),
        { ...b, segmentID:"claim", text:statement, focus:statement.split(" ")[0] }] });
      m.links = [{ relation:"compares", targetID:id, origin:"learner" }];
    });
    await f.open();
    const board = (await f.view()).board.instructions;
    const [,other] = (await f.readings()).items;
    assert.doesNotMatch(board,/field book|earlier observation|More data/);
    if (statement.length < 50) assert.match(board,/Forest cover shrank/);
    else assert.match(board,/each account/);
    if (prefix) assert.ok(!other.parts.some(p => p.segmentID === "heading"));
    if (statement.length > 10_000) assert.equal(other.parts.find(p => p.segmentID === "claim").excerpt,true);
  }
});

test("the visible reading count and pages exclude over-budget companions retained for revocation", async () => {
  const f = await fixture("reading","The southern ferry leaves at noon. ".repeat(195),(m,linked) => {
    const id = randomUUID();
    linked.push({ ...m, id, order:1, role:"assignment", parts:[{ ...m.parts[0], segmentID:"other", role:"assignment",
      page:7, text:"Use the crossing times provided with the tide table. ".repeat(80) }] });
    m.links = [{relation:"related",origin:"learner",targetID:id}];
  });
  await f.open();
  const lesson = await f.view(), book = await f.readings();
  assert.equal(lesson.readingItems.length,2);
  assert.equal(book.items.length,1);
  assert.equal(lesson.objective.reading.count,book.items.length);
  assert.deepEqual(lesson.objective.reading.pages,[5]);
});

test("the lesson book distinguishes a comparison diagram from the one Tutor can receive", async () => {
  const f = await fixture("figure","[figure]",(m,linked) => {
    const id = randomUUID();
    const drawing = m.parts[0];
    drawing.reading = { method:"vision", role:"figure", parentID:null };
    linked.push({ ...m, id, order:1, parts:[{ ...drawing, segmentID:"second" }] });
    m.links = [{ relation:"compares",targetID:id,origin:"learner" }];
  });
  await f.open();
  const [selected,compared] = (await f.readings()).items;
  assert.equal(selected.parts[0].textOnly,undefined);
  assert.equal(compared.parts[0].textOnly,true);
});

test("replaced source and altered pin block start, resume and further provider calls", async () => {
  const f = await fixture();
  await f.open();
  const pin = f.sessions[0].state.sourcePin;
  const items = pin.items;
  pin.items = [];
  const stale = { code: "TUTOR_STALE", statusCode: 409 };
  await assert.rejects(f.view(), stale);
  await assert.rejects(f.readings(), stale);
  pin.items = items;
  f.head.revisionId = randomUUID();
  f.part.text = "A revised section";
  for (const action of [f.open, f.view, f.readings, f.catalog, () => f.voice(false), () => f.turn("hint")]) await assert.rejects(action(), stale);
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
  assert.doesNotMatch(JSON.stringify(await given.readings()), /CANARY/u);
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

test("a flagged answer starts from the givens without sending learners to a key", async () => {
  const f = await fixture("question", "Find the missing angle.", fields => {
    fields.issue = "Check the supplied solution before relying on it.";
    fields.parts[1].reading = { role: "solution", method: "vision", uncertainty: "CANARY missing term", parentID: null };
  });
  await f.open();
  const view = await f.view();
  assert.match(view.board.instructions, /solution may contain a mistake.*givens.*\nFind the missing angle/u);
  assert.doesNotMatch(JSON.stringify(view), /CANARY|missing term/u);
  assert.doesNotMatch(view.board.instructions, /original/u);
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

test("a short table offers an actual comparison, keeping closed or uncertain cells off the board", async () => {
  for (const concern of [undefined, "Check the number"]) {
    const table = await fixture("table", "Run | Error | Duration", fields => {
      fields.parts[0].reading = { method: "text", role: "table", cells: ["Run","Error","Duration"], parentID: null };
      for (const label of ["Morning","Night"]) fields.parts.push({ ...fields.parts[0], segmentID: label,
        text: label + " | 4 | 20 min", ...(concern && { concern }),
        reading: { method: "text", role: "row", cells: [label,"4","20 min"], parentID: "s" } });
    });
    await table.open();
    const task = (await table.view()).board.instructions;
    if (concern) assert.doesNotMatch(task, /Morning|Night/u);
    else assert.match(task, /Morning.*Night.*Error.*Duration/u);
    assert.doesNotMatch(task, /CANARY/u);
  }
});

test("drawing labels stay attached to the original, while headings, givens and tasks stay together", async () => {
  const f = await fixture("question", "Find the missing angle.", fields => {
    const part = fields.parts[0];
    const line = (segmentID, text, role, parentID = null) => ({ ...part, role: role === "figure" ? "figure" : "reading",
      segmentID, text, reading: { method: "vision", role, parentID } });
    fields.parts.unshift(line("h","## Construction","heading"), line("f","[figure]","figure"),
      line("l","β","body","f"), line("g","x = 20°","given","f"), line("s2","AB = BC","body"));
  });
  await f.open();
  assert.equal((await f.view()).board.instructions, "Construction\nx = 20°\nAB = BC\nFind the missing angle.");
});

test("a numbered title is not a standalone instruction when the whole stem cannot fit", async () => {
  const f = await fixture("question", "3. At the market", fields => {
    fields.parts.splice(1, 0, { ...fields.parts[0], segmentID: "passage", role: "reading", text: "One crate per customer. ".repeat(23) });
  });
  await f.open();
  const board = (await f.view()).board;
  assert.match(board.instructions, /full question/);
  assert.doesNotMatch(board.instructions, /At the market/);
});

test("ordinary text stems, choices and subparts arrive on the opening board in source order", async () => {
  const f = await fixture("question", "Find its average speed.", fields => {
    const line = { ...fields.parts[0], role: "reading" };
    fields.parts.unshift({ ...line, segmentID: "stem", text: "A train travels 10 km in 5 minutes." });
    fields.parts.push({ ...line, segmentID: "a1", text: "A. 2 km/min" },
      { ...line, segmentID: "b1", text: "B. 5 km/min" },
      { ...line, segmentID: "sub", text: "Explain the units." });
  });
  await f.open();
  assert.equal((await f.view()).board.instructions,
    "A train travels 10 km in 5 minutes.\nFind its average speed.\nA. 2 km/min\nB. 5 km/min\nExplain the units.");
});

test("recent lessons share one revision check and archived excerpts never escape in general history", async () => {
  const f = await fixture("reading", "Formerly public text.");
  await f.open();
  await f.open();
  const count = f.head.catalogs;
  assert.equal((await f.catalog()).sessions.length, 2);
  assert.equal(f.head.catalogs, count);
  f.head.revisionId = randomUUID();
  const refreshed = await f.catalog();
  assert.equal(refreshed.sessions.length, 2);
  assert.equal(f.head.catalogs, count + 1);
  assert.doesNotMatch(JSON.stringify(refreshed), /readingGoal|readingPin|segmentID/u);
  f.head.archived = true;
  f.head.revisionId = randomUUID();
  const general = await f.general();
  assert.deepEqual(general.sessions, []);
  assert.doesNotMatch(JSON.stringify(general), /Formerly public text/u);
  assert.equal(f.head.catalogs, count + 2);
  await assert.rejects(f.catalog(), { code: "TUTOR_STALE", statusCode: 409 });
});

test("Live gates every new phrase and visual on the subject head, refreshing only after unrelated edits", async () => {
  const f = await fixture("reading", "A force has direction.");
  await f.open();
  await f.voice(true, "local");
  const count = f.head.catalogs;
  await f.phrase("It might point upwards.");
  await f.view();
  await f.progress();
  assert.equal(f.head.catalogs, count);
  f.head.revisionId = randomUUID();
  await f.phrase("Could it also point downwards?");
  await f.view();
  await f.progress();
  assert.equal(f.head.catalogs, count + 1);
  await f.phrase("That depends on the object.");
  assert.equal(f.head.catalogs, count + 1);
  const version = f.sessions[0].version;
  f.head.revisionId = randomUUID();
  f.part.correction = "Updated content";
  const stale = { code: "TUTOR_STALE", statusCode: 409 };
  await assert.rejects(f.phrase("Can you draw it?", { requestGraph: true }), stale);
  await assert.rejects(f.phrase("What if the object is heavier?", { origin: "speech" }), stale);
  await assert.rejects(f.progress(), stale);
  assert.equal(f.sessions[0].version, version);
  assert.equal(f.turns.length, 4);
});

test("approved text and corrections stay in untrusted content on typed and Live requests", async () => {
  for (const corrected of [false, true]) {
    const marker = "FROSTED_ORCHID";
    const f = await fixture("reading", corrected ? "Old wording." : marker, fields => {
      if (corrected) fields.parts[0].correction = marker;
    });
    await f.open();
    const view = await f.view();
    await f.voice(true, "focused");
    await f.turn("explain");
    const voice = f.voices[0];
    const privileged = [view.livePlan, view.liveBrief, voice.instructions, f.requests[0].instructions,
      ...voice.input.filter(m => m.role === "developer" || m.role === "system")];
    assert.equal(JSON.stringify(privileged).includes(marker), false);
    assert.ok(JSON.stringify(voice.input.filter(m => m.role === "user")).includes(marker));
    assert.ok(JSON.stringify(f.requests[0].input.courseSources).includes(marker));
  }
});

test("long evidence and a worked comparison never displace the independent task on either channel", async () => {
  const task = "Which claim is better supported?";
  const evidence = "Justify your choice with one detail from each document.";
  const f = await fixture("assignment", task, fields => {
    const line = fields.parts[0];
    fields.parts.push({ ...line, segmentID: "detail", role: "reading", text: evidence });
    fields.parts.unshift({ ...line, segmentID: "doc1", role: "account", text: "The report described a shortage. ".repeat(14) },
      { ...line, segmentID: "doc2", role: "account", text: "The diary mentions a surplus." },
      { ...line, segmentID: "ex", role: "example", text: "Another case resolves to 8021." });
  });
  await f.open();
  assert.equal((await f.view()).board.instructions, task + "\n" + evidence);
  await f.voice(true, "focused");
  const live = f.voices[0];
  assert.ok(live.input.at(-2).content[0].text.includes(task));
  assert.doesNotMatch(live.input.at(-2).content[0].text, /8021/u);
  assert.match(live.input.at(-1).content[0].text, /original task.*exactly.*requested evidence/u);
  assert.match(live.input[0].content[0].text, /shortage.*surplus/u);
  assert.equal(f.requests.length, 0);
});

test("a verbatim concept invites a hypothetical application without privileged source text or a new board", async () => {
  const term = "evaporative cooling";
  const f = await fixture("reading", "One way to reduce the temperature is evaporative cooling.", fields => {
    fields.parts[0].focus = term;
  });
  await f.open();
  const view = await f.view();
  assert.equal(view.objective.reading.kind, "application");
  assert.equal(readingOpening({ ...view.objective, teachingIntent: "Apply this idea." }), "application");
  const { reading: _reading, ...curriculum } = view.objective;
  assert.equal(readingOpening(curriculum), "source");
  assert.match(view.board.instructions, /new situation.*evaporative cooling/u);
  assert.doesNotMatch(view.board.instructions, /think of|invent|make up/iu);
  assert.equal(view.objective.reading.showPassage,true);
  await f.voice(true, "focused");
  const live = f.voices[0];
  assert.match(live.input.at(-1).content[0].text, /hypothetical.*board’s decision/u);
  assert.ok(live.input.at(-2).content[0].text.includes(view.board.instructions));
  assert.doesNotMatch(JSON.stringify([view.livePlan, live.instructions, live.input.at(-1)]), /evaporative cooling/u);
  assert.equal(f.requests.length, 0);
  await f.turn("hint");
  assert.match(f.requests[0].input.purpose, /new situation/u);
  assert.equal(f.requests[0].input.currentPrompt, view.board.instructions);
});

test("a short formula reference includes all its conditions or stays in the book", async () => {
  for (const change of [{},{ concern:"Check this sign" },{ correction:"x > 0" },{ text:"A".repeat(900) }]) {
    const f = await fixture("reference","Rule for logs",(m) => {
      m.parts[0].focus = "Rule for logs";
      m.parts[0].reading = { method:"text",role:"heading" };
      for (const [segmentID,text,role] of [["eq","log(ab) = log(a) + log(b)","equation"],["condition","For a, b > 0.","body"]]) {
        m.parts.push({sourceID,segmentID,role:"reference",text,page:5,visibility:"open",reading:{method:"text",role},
          ...(segmentID === "condition" && change)});
      }
    });
    await f.open();
    const view = await f.view();
    assert.equal(!!view.objective.reading.showPassage,!Object.keys(change).length);
    if (!Object.keys(change).length) {
      assert.match(view.board.instructions,/When could you use.*Rule for logs.*check/u);
      assert.deepEqual((await f.readings()).items[0].parts.map(p=>p.segmentID),["s","eq","condition"]);
    }
  }
});

test("a case is offered on the opening only and requested through the selected teaching account", async () => {
  const f = await fixture("reference", "In a circular orbit the speed depends on radius.", fields => {
    fields.parts[0].focus = "circular orbit";
  });
  await f.open();
  const before = await f.view();
  assert.equal(before.canTryExample, true);
  assert.equal(f.requests.length, 0);
  await f.turn("next");
  assert.equal(f.requests.length, 1);
  const [{ selection, instructions, input }] = f.requests;
  assert.equal(selection.connectionID, f.input.selection.connectionID);
  assert.equal(input.currentPrompt, before.board.instructions);
  assert.match(instructions,/explicitly hypothetical case/u);
  assert.equal(input.courseSources.readings[0].parts[0].text, f.part.text);
  const after = await f.view();
  assert.equal(after.canTryExample, undefined);
  assert.notEqual(after.board.id, before.board.id);
  assert.equal(after.history.at(-1).supplemental, true);
  assert.equal(after.proficiency, null);
  assert.doesNotMatch(JSON.stringify(f.requests), /CANARY/u);
  await f.voice(false, "focused");
  assert.match(JSON.stringify(f.voices[0].input), /orbital radius doubles/u);
  assert.doesNotMatch(f.voices[0].input.at(-1).content[0].text, /new, concrete situation/u);
});

test("when the passage is not visible, offer a concrete way in without substituting a later example’s question", async () => {
  for (const issue of [null, "Check the reference against the original."]) {
    const f = await fixture("reading", "Diffusion moves particles.", fields => {
      fields.issue = issue;
      fields.parts.push({ ...fields.parts[0], role: "question", segmentID: "demo", text: "What shape is this?",
        ...(issue && { concern: issue }) });
      fields.parts[0].focus = "Diffusion";
    });
    await f.open();
    const view = await f.view();
    assert.equal(view.objective.reading.showPassage,undefined);
    assert.equal(view.canTryExample,true);
    const task = view.board.instructions;
    assert.match(task, /try a short example.*Diffusion.*ask a question/u);
    assert.doesNotMatch(task, /shape/u);
    await f.voice(true,"local");
    const instruction=f.voices[0].input.at(-1).content[0].text;
    assert.match(instruction,/offers a choice.*supply the case/u);
    assert.doesNotMatch(instruction,/Diffusion|shape/u);
  }
});

test("focus is ignored on corrections, uncertain claims and missing spans", async () => {
  for (const change of [{ correction: "Fog forms at night." }, { concern: "verify" }, { text: "Water freezes." }]) {
    const f = await fixture("reading", "Fog cools the surface.", fields => {
      Object.assign(fields.parts[0], { focus: "Fog" }, change);
    });
    await f.open();
    assert.doesNotMatch((await f.view()).board.instructions, /new situation|try a short example/u);
  }
});

test("a prose example starts from a term in the example and asks for contextual evidence", async () => {
  for (const [term, sentence] of [
    ["framing", "The way the two offers were worded illustrates framing."],
    ["방에", "방에 책이 있어요."],
  ]) {
    const f = await fixture("example", sentence, fields => {
      Object.assign(fields.parts[0], { role:"reading", focus:term, reading:{role:"body",method:"text",parentID:null} });
    });
    await f.open();
    const view = await f.view();
    const prompt = "Open the example on page 5. What does “"+term+"” mean here? Pick one nearby detail that helps you explain it.";
    assert.equal(view.board.instructions,prompt);
    assert.equal(view.objective.reading.kind,"example");
    assert.equal(view.canTryExample,undefined);
    assert.doesNotMatch(JSON.stringify(view.board),/CANARY/u);
    assert.equal(f.requests.length,0);
    await f.voice(true,"local");
    const live = f.voices[0];
    assert.ok(live.input.at(-2).content[0].text.includes(prompt));
    assert.match(live.input.at(-1).content[0].text,/selected example.*board question/u);
    assert.ok(!live.input.at(-1).content[0].text.includes(term));
  }
});

test("a new interpretation question never targets a worked result, heading, detached label or changed passage", async () => {
  for (const change of [{role:"example"},{focus:"unprinted"},{kind:"step"},{kind:"heading"},
    {parentID:"drawing"},{concern:"Check this reading."},{correction:"Choose a route."}]) {
    const f = await fixture("example","A switch illustrates branching.",fields=>{
      const {kind="body",parentID=null,...edits}=change;
      Object.assign(fields.parts[0],{role:"reading",focus:"branching",reading:{role:kind,method:"text",parentID},...edits});
      if(parentID) fields.parts.unshift({sourceID,segmentID:parentID,page:5,text:"[figure]",role:"figure",visibility:"open",
        reading:{role:"figure",method:"text",parentID:null}});
    });
    await f.open();
    assert.doesNotMatch((await f.view()).board.instructions,/nearby detail/u);
  }
});

test("a worked opening can identify an intermediate relation but never quotes a final or solitary equation", async () => {
  for (const [formula,display] of [["P + Q = R"], ["W_load = F d","\\(W_{load} = F d\\)"],
      ["τ_{rod} = T x","\\(τ_{rod} = T x\\)"], ["A = v × t"], ["A + B = \\text{run_test}"]]) for (const final of [true, false]) {
    const f = await fixture("example", formula, fields => {
      fields.parts.unshift({ ...fields.parts[0], segmentID: "method", text: "Using vector addition", focus: "vector addition" });
      fields.parts[1].reading = { role: "step", method: "text", parentID: null };
      if (!final) fields.parts.push({ ...fields.parts[1], segmentID: "end", text: "P = 3822" });
    });
    await f.open();
    const board = (await f.view()).board.instructions;
    assert.match(board, /vector addition/u);
    assert.equal(board.includes(display ?? formula), !final);
    if (!final && !display) assert.doesNotMatch(board,/\\\(/u);
    assert.doesNotMatch(board, /3822/u);
    await f.voice(true, "local");
    assert.match(f.voices[0].input.at(-1).content[0].text, /selected example/u);
  }
});

test("only two account sources linked for comparison introduce an account comparison", async () => {
  for (const [role, relation] of [["reading", "compares"], ["account", "related"], ["account", "compares"]]) {
    const f = await fixture(role, "The field was dry.", (fields, linked) => {
      const id = randomUUID();
      linked.push({ ...fields, id, order: 1, parts: [{ ...fields.parts[0], segmentID: "second", text: "The well was empty." }] });
      fields.links = [{ relation, origin: "learner", targetID: id }];
    });
    await f.open();
    const board = (await f.view()).board.instructions;
    await f.voice(true, "local");
    assert.match(f.voices[0].input[0].content[0].text, /well was empty/u);
    assert.equal(board.includes("both accounts"), role === "account" && relation === "compares");
  }
});
