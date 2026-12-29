import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { materialSelection, selectGuideMaterials } from "../dist/material-reading.js";

const prompt = { role: "question", visibility: "open", text: "Which port?" };
const answer = { role: "solution", visibility: "answer", text: "West" };
const section = () => ({
  id: randomUUID(), role: "question", selected: true, protectedFields: ["title"], title: "Ports",
  parts: [prompt, answer], links: [{ relation: "uses", targetID: randomUUID() }], issue: "Check the port."
});

test("selection requires distinct normalized IDs and 1–2000 explicit boolean choices", () => {
  const rows = Array.from({ length: 2000 }, () => ({ id: randomUUID(), selected: true }));
  const first = { id: "abcdefab-0123-4567-89ab-cdef12345678", selected: false };
  assert.deepEqual(materialSelection.parse(rows), rows);
  for (const invalid of [[], [...rows, first], [first, { id: first.id.toUpperCase(), selected: true }],
    [{ id: first.id }], [{ ...first, selected: 1 }], [{ ...first, id: "bad" }], [{ ...first, links: [] }]])
    assert.equal(materialSelection.safeParse(invalid).success, false);
});

test("selection only changes explicit choices and protects them once, preserving private attachments", () => {
  const items = [section(), { ...section(), selected: false }, section()];
  const expected = structuredClone(items);
  expected[0].selected = false;
  expected[1].selected = true;
  for (const item of expected.slice(0, 2)) item.protectedFields.push("selected");
  const changes = expected.slice(0, 2).map(({ id, selected }) => ({ id, selected }));
  selectGuideMaterials(items, changes);
  selectGuideMaterials(items, changes);
  assert.deepEqual(items, expected);
});

test("one unavailable or protected section rejects every change", () => {
  const warning = "The answer may be visible in the original.";
  const hidden = ["hint", "work", "solution", "rubric"];
  for (const override of [null, { priorVersion: "saved" }, { role: "notice" }, { issue: warning }, { parts: [] },
    ...hidden.map(role => ({ role })), ...[{ concern: warning }, { visibility: "private" },
      ...hidden.map(role => ({ role })), ...["response", "deleted", "solution"].map(role => ({ reading: { role } }))
    ].map(fields => ({ parts: [{ ...prompt, ...fields }, prompt] }))]) {
    const first = section(), second = { ...section(), ...override };
    const items = override ? [first, second] : [first];
    const before = structuredClone(items);
    assert.throws(() => selectGuideMaterials(items, [first, second].map(({ id }) => ({ id, selected: false }))),
      { code: override ? "INVALID_SELECTION" : "NOT_FOUND" });
    assert.deepEqual(items, before);
  }
});
