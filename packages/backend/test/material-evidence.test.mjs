import assert from "node:assert/strict";
import { test } from "node:test";
import { evidenceKey, materialEvidence, restrictedClaims, withdrawnEvidence } from "../dist/material-evidence.js";
import { objectiveInputs, sourceKey } from "../dist/objectives-design.js";

const sourceID = "file";
const original = { sourceID, segmentID: "a", text: "A copper wire carries charge.", role: "reading", visibility: "open", page: 1 };
const adjacent = { ...original, segmentID: "b", text: "Adjacent canary" };
const edition = (parts, changes = {}) => ({ sourceID, retired: false,
  item: { selected: true, role: "reading", links: [], parts, ...changes } });
const cite = (allowed, p) => allowed(p.sourceID, p.segmentID, p.text, p.reading);

test("reviewed witnesses need exact source, segment, current text and permission", () => {
  for (const change of [{ correction: "A silver wire" }, { concern: "blurred" }, { addition: "authored" },
      { label: true }, { context: true }, { visibility: "private" }, { role: "solution" }, { role: "rubric" },
      { role: "work" }, { role: "question" }, { role: "assignment" }, { role: "hint" }, { role: "notice" },
      { reading: { uncertainty: "blurred" } }, { reading: { role: "response" } }, { reading: { role: "solution" } },
      { reading: { role: "deleted" } }, { reading: { role: "blank" } }, { reading: { role: "annotation" } },
      { reading: { cells: ["x", "Answer: canary"] } }, { reading: { marks: "correct: canary" } }]) {
    const allowed = materialEvidence([], [edition([original, { ...adjacent, ...change }])], new Set());
    assert.equal(cite(allowed, original), true);
    assert.equal(cite(allowed, adjacent), false, JSON.stringify(change));
  }
  const allowed = materialEvidence(["another"], [edition([original], { issue: "General caveat" })], new Set());
  assert.equal(cite(allowed, original), true);
  assert.equal(cite(allowed, { ...original, text: original.text + " More." }), false);
  assert.equal(cite(allowed, { ...original, sourceID: "another" }), false);
  assert.equal(cite(allowed, adjacent), false);
});

test("an explicit empty reading, a protected regrouping or conflicting editions cannot restore permission", () => {
  const ordinary = edition([original]), withheld = edition([{ ...original, visibility: "answer" }]);
  for (const editions of [[], [withheld, ordinary], [ordinary, withheld], [{ ...ordinary, retired: true }],
      [edition([original], { role: "question" })], [edition([original], { selected: false })],
      [edition([original], { links: [{ relation: "uses", onlySegments: true, origin: "learner" }] })],
      [edition([original], { missingContext: true })]]) {
    assert.equal(cite(materialEvidence([sourceID], editions, new Set()), original), false);
  }
  assert.equal(cite(materialEvidence([], [ordinary], new Set(["file/a"])), original), false);
  const authored = materialEvidence([], [], new Set());
  assert.equal(cite(authored, original), true);
  assert.equal(cite(authored, { ...original, text: "Answer: canary" }), false);
  assert.equal(cite(authored, { ...original, reading: { role: "solution" } }), false);
});

test("one revoked witness invalidates the mixed proof without suppressing a supported sibling", () => {
  const entries = [original, adjacent];
  const refs = entries.map(({ segmentID, text }) => ({ sourceID, segmentID, quote: text }));
  const base = { subjectID: "subject", isRetired: false };
  const concept = { ...base, id: "c", kind: "concept", fields: { name: "Metals" } };
  const fact = (id, evidence) => ({ ...base, id, kind: "fact", fields: { conceptID: "c", statement: id, evidence, kind: "fact" } });
  const records = [concept, fact("mixed", refs), fact("clean", [refs[0]])];
  const inputs = (items, history = new Map()) => {
    const allowed = materialEvidence([], items, new Set());
    const originals = new Map(entries.filter(p => cite(allowed, p)).map(p => [sourceKey(sourceID, p.segmentID), p.text]));
    return objectiveInputs(["c"], records, originals, history)[0];
  };
  const [part] = inputs([edition(entries)]).parts;
  const goals = records.slice(1).map(({ id, fields }) => ({ id, materialIDs: [id], criteria: [{ evidence: fields.evidence }] }));
  const history = new Map([["c", { parts: [{ ...part, unresolved: [], objectives: goals }], recheck: [] }]]);
  const restricted = [edition([original]), edition([adjacent], { role: "solution" })];
  const pending = inputs(restricted);
  assert.deepEqual(Object.keys(pending.parts[0].units), ["clean"]);
  assert.ok(!JSON.stringify(pending.parts[0].data).includes("canary"));
  assert.deepEqual(inputs(restricted, history).accepted.flatMap(p => p.objectives.map(g => g.id)), ["clean"]);
});

test("withdrawals affect supporting facts, endpoint definitions and inference checks independently of order", () => {
  const before = { kind: "material", fields: edition([original, adjacent]).item };
  const change = fields => withdrawnEvidence([{ before, after: { ...before, fields: { ...before.fields, ...fields } } }]);
  assert.deepEqual([...change({ title: "New title" })], []);
  assert.equal(change({ links: [{ relation: "uses", onlySegments: true, origin: "inferred" }] }).size, 2);
  assert.equal(change({ role: "solution" }).size, 2);
  assert.equal(withdrawnEvidence([{ before, after: { ...before, isRetired: true } }]).size, 2);
  const withdrawn = change({ parts: [original, { ...adjacent, correction: "Silver" }] });
  assert.deepEqual([...withdrawn], [evidenceKey(sourceID, adjacent.segmentID)]);
  const evidence = [{ sourceID, segmentID: adjacent.segmentID, quote: adjacent.text }];
  const records = [
    { kind: "connection", id: "via-fact", fields: { supportingFactIDs: ["fact"] } },
    { kind: "connection", id: "via-concept", fields: { toConceptID: "concept" } },
    { kind: "connection", id: "via-proof", fields: { inferenceReview: { evidence } } },
    { kind: "fact", id: "fact", fields: { conceptID: "concept" } },
    { kind: "concept", id: "concept", fields: { evidence } },
    { kind: "fact", id: "unrelated", fields: { evidence: [{ ...evidence[0], sourceID: "other" }] } },
  ];
  const held = restrictedClaims(records, ref => !withdrawn.has(evidenceKey(ref.sourceID, ref.segmentID)));
  assert.deepEqual(held, new Set(["fact", "concept", "via-fact", "via-concept", "via-proof"]));
});
