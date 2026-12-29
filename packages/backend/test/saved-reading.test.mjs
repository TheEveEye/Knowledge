import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import * as t from "../dist/schema.js";
import { ChatService } from "../dist/chat.js";
import { connectDatabase } from "../dist/database.js";
import { hash, ownedSubject } from "../dist/core.js";
import { LibraryService, writeRevision } from "../dist/library.js";
import { MaterialService } from "../dist/materials.js";
import { RecallService } from "../dist/recall.js";
import { designVersion } from "../dist/recall-design.js";

const local = /^\/tmp\/tutor-live\.[A-Za-z0-9]{6,8}$/u.test(process.env.DB_HOST) &&
  process.env.SOURCE_DIRECTORY === process.env.DB_HOST + "/sources" &&
  process.execArgv.includes("./tests/tutor-live/offline.mjs");
test("correcting a saved reading revokes old quotations for chat and Recall",
  { skip: !local && "Use the offline Tutor fixture's disposable database" }, async suite => {
    const { assertOffline, networkAudit } = await import("../../../tests/tutor-live/offline.mjs");
    assert.equal(process.env.DB_USER, "knowledge_api");
    assert.equal(process.env.DB_PASSWORD_FILE, undefined);
    const { db, pool } = connectDatabase();
    suite.after(() => pool.end());
    const userId = randomUUID(), sourceID = randomUUID(), unselected = randomUUID();
    await db.insert(t.user).values({ id: userId, email: "saved@example.test", name: "Reader" });
    const { subject } = await new LibraryService(db).create(userId, randomUUID(), "Wires");
    const subjectId = subject.id, owner = { userId, subjectId };
    const selection = { model: "fixture", reasoning: "automatic", connectionID: null, funding: "api" };
    const reading = i => ({ role: "body", method: "text", parentID: null,
      links: [{ targetID: "0", label: "RAW_LINK" }], ...(i === 4 && { uncertainty: "RAW_UNCERTAINTY" }) });
    const lines = ["Answer: PRIVATE_KEY", "A wire carries charge.", "Copper is a conductor.", "REPLACED_METAL", "Check the final unit.", "EXCLUDED_LINE"];
    const correction = "A silver wire conducts electricity.";
    const ref = index => ({ sourceID, segmentID: String(index), quote: lines[index] });
    for (const id of [sourceID, unselected]) {
      const values = id === sourceID ? lines : ["EMPTY_DECISION", "UNSAVED_NEIGHBOR"];
      await db.insert(t.sources).values({ ...owner, id, title: "Wire", kind: "text", storageKey: randomUUID(),
        digest: hash(values), byteCount: 400, status: "ready" });
      await db.insert(t.passages).values(values.map((text, ordinal) => ({
        ...owner, sourceId: id, text, ordinal, id: String(ordinal), section: "RAW_SECTION", reading: reading(ordinal),
      })));
    }
    await db.insert(t.imports).values({ ...owner, sourceId: unselected, baseRevisionId: subject.revisionID,
      selection, status: "saved", draft: { materials: [] } });
    const record = (kind, fields) => ({ kind, fields, id: fields.id ?? randomUUID(), subjectID: subjectId,
      isRetired: false, redirectID: null, protectedFields: [] });
    const wire = record("concept", { name: "Wire", evidence: [ref(1)] });
    const copper = record("concept", { name: "Copper", evidence: [ref(2)] });
    const empty = record("concept", { name: "EMPTY_CONCEPT", evidence: [{ sourceID: unselected, segmentID: "0", quote: "EMPTY_DECISION" }] });
    const fact = record("fact", { conceptID: wire.id, statement: lines[1], evidence: [ref(1)] });
    const stale = record("fact", { conceptID: wire.id, statement: "REPLACED_CLAIM", evidence: [ref(3)] });
    const link = record("connection", { fromConceptID: wire.id, toConceptID: copper.id, supportingFactIDs: [fact.id],
      explanation: "Wire and copper", evidence: [ref(1)] });
    const material = record("material", { id: randomUUID(), sourceID, role: "reading", title: "Wire", issue: null, links: [],
      protectedFields: [], author: null, collection: null, selected: true, structure: 2, order: 0,
      parts: lines.slice(0,5).map((text, i) => ({ sourceID, segmentID: String(i), text, page: null, reading: reading(i),
        role: i ? "reading" : "solution", visibility: i ? "open" : "answer" })) });
    const records = [wire, copper, empty, fact, stale, link, material];
    const { revisionID } = await db.transaction(async tx => writeRevision(tx, userId, await ownedSubject(tx, userId, subjectId, true),
      randomUUID(), [], records, "manual", "Imported readings"));
    const stop = new Error("Stop at the offline provider boundary"), plans = [];
    const recall = new RecallService(db, { respond: async (_user, _selection, kind, _instructions, input) => {
      assert.equal(kind, "recall_plan");
      plans.push(JSON.parse(input[0].content));
      throw stop;
    } }, { complete: () => assert.fail("The affected connection must be replanned") });
    // Match the exact saved signature to exercise reuse across a reading-only edit.
    await db.insert(t.recallMaterials).values(recall.units(records).map(u => ({
      ...owner, id: u.key, entityId: u.key, revisionId: revisionID, signature: u.signature, status: "ready",
      snapshot: { ...u.snapshot, ...(u.key === link.id && { evidence: [ref(1), ref(2), ref(3)], learningPlan: { reason: "OLD_PLAN" } }) },
      bank: { policyVersion: designVersion, questions: [{ prompt: "OLD_QUESTION" }] },
    })));
    const status = async () => Object.fromEntries((await db.select().from(t.recallMaterials)
      .where(eq(t.recallMaterials.subjectId, subjectId))).map(row => [row.id, row.status]));
    const service = new MaterialService(db, {});
    await service.edit(userId, subjectId, randomUUID(), 2, { id: material.id, title: "Conductors" });
    assert.deepEqual(await status(), { [fact.id]: "ready", [link.id]: "ready", [stale.id]: "ready" });
    await service.edit(userId, subjectId, randomUUID(), 3, { id: material.id, corrections: [{ segmentID: "3", text: correction }] });
    assert.deepEqual(await status(), { [fact.id]: "ready", [link.id]: "stale", [stale.id]: "stale" });

    const forbidden = /PRIVATE_KEY|REPLACED_|RAW_|EXCLUDED_LINE|EMPTY_|UNSAVED_NEIGHBOR|OLD_PLAN|OLD_QUESTION/u;
    const signal = new AbortController().signal;
    await assert.rejects(recall.generate({ ...owner, selection, input: {}, checkpoint: {} }, signal), error => error === stop);
    assert.deepEqual(plans.map(plan => plan.focusKeys), [[link.id]]);
    assert.doesNotMatch(JSON.stringify(plans), forbidden);
    assert.deepEqual(plans[0].units.find(u => u.key === link.id).evidence.map(e => e.quote), [lines[1], lines[2]]);
    for (const voice of [true, false]) {
      let calls = 0;
      const chat = new ChatService(db, { respond: async (_user, _selection, kind, _instructions, input) => {
        assert.equal(kind, "subject_chat");
        assert.doesNotMatch(JSON.stringify(input), forbidden);
        if (!calls++) {
          if (voice) assert.equal(JSON.parse(input[1].content).excerpts[0].text, correction);
          const passages = { sourceID, offset: 0, segmentIDs: [], query: "" };
          const tools = [["passages", { ...passages, query: "silver" }], ["passages", { ...passages, segmentIDs: ["0", "3", "5"] }],
            ["passages", { ...passages, sourceID: unselected }], ["browse", {}], ["recall", {}],
            ["passages", { ...passages, query: "replaced" }], ["passages", { ...passages, segmentIDs: ["4"] }]];
          return { text: "", output: tools.map(([name, args], index) => ({
            type: "function_call", name, arguments: JSON.stringify(args), call_id: String(index),
          })) };
        }
        const outputs = input.filter(m => m.type === "function_call_output").map(m => JSON.parse(m.output));
        for (const page of outputs.slice(0, 2)) {
          assert.deepEqual(page.items.map(p => p.text), [correction]);
          assert.equal(page.items[0].learnerCorrection, true);
        }
        assert.equal(outputs[2].code, "NOT_FOUND");
        assert.ok(outputs[3].items.some(r => r.id === wire.id));
        assert.ok(outputs[4].items.some(r => r.id === link.id && !r.current));
        assert.deepEqual(outputs[5].items, []);
        assert.match(outputs[6].items[0].uncertainty, /Check this reading/);
        return { text: "Done", output: [] };
      } });
      await chat.subject(userId, subjectId, selection, [{ role: "user", content: "silver" }], signal, () => {}, voice);
      assert.equal(calls, 2);
    }
    let turns = 0;
    const concurrent = new ChatService(db, { respond: async () => {
      assert.equal(++turns, 1, "Do not send stale excerpts on another chat turn");
      await service.archive(userId, subjectId, sourceID, randomUUID(), 4, true);
      return { text: "", output: [{ type: "function_call", name: "sources", arguments: "{}", call_id: "1" }] };
    } });
    await assert.rejects(concurrent.subject(userId, subjectId, selection, [{ role: "user", content: "wire" }], signal,
      () => {}, true), { code: "MATERIAL_CHANGED" });
    assert.equal((await status())[fact.id], "stale");
    assertOffline();
    assert.equal(networkAudit().livePosts + networkAudit().responsePosts, 0);
  });
