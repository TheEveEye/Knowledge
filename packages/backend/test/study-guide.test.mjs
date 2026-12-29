import { test } from "node:test";
import assert from "node:assert/strict";
import { extractPassages } from "../dist/files.js";
import { guideInput, guideWindows, checkGuide, guideSchema, assembleGuide } from "../dist/study-guide.js";
import { planGuide } from "../dist/study-guide-worker.js";
import { reviseMaterial } from "../dist/material-reading.js";
import { canStartReading } from "../dist/lesson-reading.js";

const source = t => extractPassages(Buffer.from(t), "markdown");
const section = (first, role, changes) => ({ first, role, title: "Work with this example", author: null, check: "clear",
  related: [], compare: [], needs: [], ...changes });
async function assemble(text, sections) {
  const reading = await source(text);
  const input = guideInput("src", reading), pages = guideWindows(input);
  const guide = guideSchema.parse({ sections });
  checkGuide(pages[0], guide);
  return assembleGuide(input, [guide]);
}

test("a numbered key can follow tasks recognized only in the guide, without teaching from its words", async () => {
  const text = "# Questions\n1. Is one source sufficient? Give reasons.\n2. Suggest another record.\n# Answer key\n1. SECRET-A\n2. SECRET-B";
  const input = guideInput("src", await source(text));
  assert.doesNotMatch(JSON.stringify(guideWindows(input)), /SECRET/);
  const [first, second] = await assemble(text, [section(1,"question"),section(2,"question")]);
  assert.deepEqual(first.parts.map(p => p.visibility), ["open","answer"]);
  assert.deepEqual(second.parts.map(p => p.visibility), ["open","answer"]);
  assert.match(first.parts[1].text, /SECRET-A/);
  assert.match(second.parts[1].text, /SECRET-B/);
  assert.throws(() => reviseMaterial([first,second],{id:first.id,splitAt:first.parts[1].segmentID}), { code: "INVALID_SPLIT" });
});

test("unique adjacent solution belongs to its task, repeated numbers require review", async () => {
  const [task] = await assemble("# Task\nTwo tickets cost five coins. Estimate the cost per ticket.\n# Solutions\nHalf of five.",
    [section(1,"question")]);
  assert.equal(task.parts[1].visibility,"answer");
  const items = await assemble("# I\n1. State an alternative.\n# II\n1. Name one benefit.\n# Solutions\n1. SECRET",
    [section(1,"question"),section(2,"question")]);
  assert.equal(items.length,3);
  assert.equal(items[2].selected,false);
  assert.equal(items[2].role,"solution");
  assert.doesNotMatch(JSON.stringify(items.slice(0,2)), /SECRET/);
});

test("answer tables and descendants stay together and out of mapping, public titles and lessons", async () => {
  for (const text of [
    "| Problem | Answer |\n| --- | --- |\n| 6 × 7 | 42 |\n| 5 × 7 | 35 |",
    "Task\tSolution\n6 × 7\t42\n5 × 7\t35",
  ]) {
    const input = guideInput("src",await source(text));
    assert.deepEqual(guideWindows(input),[]);
    const rows = assembleGuide(input,[]);
    assert.equal(rows.length,1);
    assert.equal(rows[0].parts.length,3);
    assert.equal(rows[0].selected,false);
    assert.equal(rows[0].title,"Protected material");
    assert.ok(rows[0].parts.every(p => p.visibility === "answer"));
    assert.equal(canStartReading({ ...rows[0], editable:true, canDiscuss:true },rows[0].parts),false);
  }
  const groups = await assemble("1. Reference\n    - SECRET\n        - SECRET",
    [section(1,"solution"),section(2,"reading")]);
  assert.ok(groups.length > 0 && groups.every(m => !m.selected));
  assert.ok(groups.flatMap(m => m.parts).every(p => p.visibility === "answer"));
});

test("comparisons bind to exact evidence, notices are reviewable and doubtful groups stay flagged", async () => {
  const [notice,letter,record,task] = await assemble("Due Tuesday\nLetter by Sato\nEntry by Chan\nWhat can you conclude?",
    [section(1,"notice"),section(2,"account",{ author: "Sato", compare:[3] }),
      section(3,"account",{ author: "Ghost",check:"conflict" }),section(4,"question",{ needs:[2,3] })]);
  assert.equal(notice.selected,false);
  assert.equal(letter.author,"Sato");
  assert.equal(record.author,null);
  assert.ok(record.issue);
  assert.equal(record.links[0].targetID,letter.id);
  assert.deepEqual(task.links.map(l => [l.relation,l.targetID]),[["uses",letter.id],["uses",record.id]]);
  assert.equal(record.parts[0].text,"Entry by Chan");
});

test("strict section starts, references and safe titles cannot create or skip source lines", async () => {
  const input = guideInput("src",await source("A first line\nB second line\nC final line"));
  const [window] = guideWindows(input);
  const a = section(1,"reference");
  for (const sections of [[section(2,"reading")],[a,a],[a,section(4,"reading")],
      [{ ...a, needs:[1000] }],[{ ...a, title:"Answer: 73" }],[{ ...a, title:"Run\ncode" }]]) {
    assert.throws(() => checkGuide(window,{ sections }),{ code:"INVALID_GUIDE" });
  }
  const mapped = assembleGuide(input,[{ sections:[a] }]);
  assert.deepEqual(mapped[0].parts.map(p => p.text),["A first line","B second line","C final line"]);
  assert.equal(new Set(mapped[0].parts.map(p => p.segmentID)).size,3);
});

test("a correction to table cells replaces the automatic title, while original cells stay available in Study", async () => {
  const { lines } = guideInput("src",await source("| Time | Count |\n| --- | --- |\n| noon | 11 |"));
  const item = lines[0].owner;
  assert.equal(item.title,"Time · Count");
  reviseMaterial([item],{id:item.id,corrections:[{segmentID:item.parts[0].segmentID,text:"Date · Number"}]});
  assert.equal(item.title,"Date · Number");
  assert.deepEqual(item.parts[0].reading.cells,["Time","Count"]);
});

test("guide requests drain successful siblings, resume sparse windows and reject changed receipts", async () => {
  const notes = await source(Array.from({length:850},(_,i) => "Line " + i + " records a measurement.").join("\n"));
  const windows = guideWindows(guideInput("src",notes));
  assert.ok(windows.length > 4);
  const receipts = [], requests = [];
  let active = 0, peak = 0, writes = 0;
  const job = { selection:{}, checkpoint:{} };
  const ai = { async respond(_user,_selection,kind,_instructions,[payload]) {
    assert.equal(kind,"study_guide");
    const { lines:[{n}] } = JSON.parse(payload.content);
    requests.push(n);
    peak = Math.max(peak,++active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    if (n === windows[1].lines[0].n && requests.length <= 4) throw Error("offline");
    return { text:JSON.stringify({sections:[section(n,"reading")]}) };
  } };
  const queue = { report:async()=>{}, checkpoint:async (_job,checkpoint,progress) => {
    assert.equal(++writes,1);
    await new Promise(resolve => setImmediate(resolve));
    receipts.push(structuredClone({ checkpoint,progress }));
    writes--;
  } };
  const run = () => planGuide(ai,queue,job,"src",notes,new AbortController().signal);
  await assert.rejects(run(),/offline/);
  assert.equal(peak,4);
  assert.equal(writes,0);
  assert.equal(receipts.length,3);
  assert.equal(Object.keys(receipts[0].checkpoint.guideSections).length,1);
  job.checkpoint = receipts.at(-1).checkpoint;
  const result = await run();
  assert.equal(result.flatMap(m => m.parts).length,notes.length);
  assert.equal(requests.length,windows.length+1);
  assert.equal(receipts.at(-1).progress.completed,notes.length);
  job.checkpoint = receipts.at(-1).checkpoint;
  job.checkpoint.guideSections[0].guide.sections[0].first = 100;
  await assert.rejects(run(),{ code:"INVALID_CHECKPOINT" });
  assert.equal(requests.length,windows.length+1);
});
