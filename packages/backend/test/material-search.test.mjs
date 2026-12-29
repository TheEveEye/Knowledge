import assert from "node:assert/strict";
import { test } from "node:test";
import { searchMaterials } from "../dist/material-search.js";

function collection(...rows) {
  const summaries = rows.map(([title, , options], n) => ({
    id: String(n), title, sourceIDs: ["s"], version: "original", ...options,
  }));
  const parts = rows.map(([, fields]) => (Array.isArray(fields) ? fields : [fields])
    .map(p => ({ visibility: "open", ...(typeof p === "string" ? { text: p } : p) })));
  return query => searchMaterials(query, summaries, id => parts[Number(id)], () => "Workshop notes");
}

test("rank literal names before word matches, followed by labelled partial matches", () => {
  const search = collection(
    ["Tides", "Compare the lunar and solar effects."],
    ["Lunar tides and solar tides", "Draw the cycle."],
    ["Solar and lunar", "Shade the bright half."],
    ["Tides lunar solar", "Where are the peaks?"],
  );
  const snapshot = structuredClone(search(""));
  const hits = search("tides lunar solar");
  assert.deepEqual(hits.map(i => i.id), ["3", "1", "0", "2"]);
  assert.deepEqual(hits.map(i => !!i.partialMatch), [false, false, false, true]);
  assert.deepEqual(search(""), snapshot);
  assert.deepEqual(search("What can I do with the lunar tides?").map(i => i.id).slice(0, 3), ["1", "3", "0"]);
  assert.equal(search("When can I find the giant squid?").length, 0);
});

test("explicit pages are exact filters, including when a file contains double digit page numbers", () => {
  const search = collection(["Jet streams", "Wind speed", { pages: [11] }],
    ["Clouds", "Estimate wind speed.", { pages: [1, 2] }], ["Page 1", "Wind speed."]);
  for (const q of ["page 1", " P. 1  ", "p 1 speed wind", "page 1 wind speed"]) {
    assert.deepEqual(search(q).map(i => i.id), ["1"]);
  }
  assert.deepEqual(search("Page 3"), []);
  assert.equal(search("workshop notes").length, 3);
});

test("retain symbols, accents, names and numeric conditions without guessing a different inequality", () => {
  const search = collection(["Étudier les marées", "Vérifier la hauteur", { author: "Sølvi Dahl" }],
    ["Bounds", "Use z ≥ 1 and a₀ = 4."], ["Other bounds", "Use z ≤ 1 and a₀ = 5."],
    ["Frequencies", { text: "Table", reading: { cells: ["Intervals", "0.64 Hz"] } }]);
  assert.deepEqual(search("hauteur marees").map(i => i.id), ["0"]);
  assert.equal(search("Sølvi Dahl")[0].id, "0");
  assert.equal(search("z≥1")[0].id, "1");
  assert.deepEqual(search("a₀ = 4").map(i => i.id), ["1"]);
  assert.deepEqual(search("z > 1"), []);
  assert.equal(search("hz 0.64")[0].id, "3");
  assert.deepEqual(search("0.62 Hz"), []);
});

test("hidden work, excluded context, inseparable answer cells and superseded text cannot affect a search", () => {
  const search = collection(["Rocks", [
    { visibility: "answer", text: "Opaque garnet" }, { visibility: "hint", text: "Striped agate" },
    { visibility: "private", text: "Lime granite" }, { context: true, text: "Silver mica" },
    { text: "Old talc", correction: "Pink quartz", reading: { cells: ["Grey calcite"] } },
  ]], ["Minerals", [{ text: "Blue sapphire" }, { text: "Table", reading: { cells: ["Answer: ruby"] } }]]);
  for (const query of ["opaque", "garnet opaque", "striped agate", "granite", "silver mica", "talc", "grey calcite", "ruby", "sapphire blue"]) {
    assert.deepEqual(search(query), [], query);
  }
  assert.equal(search("quartz pink")[0].id, "0");
});
