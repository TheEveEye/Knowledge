import { test } from "node:test";
import assert from "node:assert/strict";
import { extractPassages } from "../dist/files.js";
import { guideInput, guideWindows, checkGuide, guideSchema, assembleGuide } from "../dist/study-guide.js";
import { planGuide } from "../dist/study-guide-worker.js";
import { readingScope } from "../dist/reading-pages.js";
import { independent, interpretMaterial, reviseMaterial } from "../dist/material-reading.js";
import { canStartReading, publicReading, readingFocus } from "../dist/lesson-reading.js";

const source = t => extractPassages(Buffer.from(t), "markdown");
const section = (first, role, changes) => ({ first, role, title: "Work with this example", author: null, focus: null, checks: [],
  related: [], compare: [], needs: [], ...changes });
async function assemble(text, sections) {
  const reading = await source(text);
  const input = guideInput("src", reading), pages = guideWindows(input);
  const guide = guideSchema.parse({ sections });
  checkGuide(pages[0], guide);
  return assembleGuide(input, [guide]);
}

test("retired storage jobs cannot authorize a whole-source reading on preparation or resume", () => {
  for (const kind of ["pdf", "images", "text", "markdown"]) {
    for (const input of [{ materialsOnly: true }, { materialsOnly: false, guide: true }, { materialsOnly: null }])
      assert.throws(() => readingScope({ kind, readingPages: null }, input), { code: "INVALID_CHECKPOINT" });
  }
});

test("a range cannot become a whole or objective reading when resumed with different job metadata", () => {
  const readingPages = { first: 4, last: 5, total: 9 };
  const source = { kind: "pdf", readingPages };
  const job = { guide: true, readingPages };
  assert.deepEqual(readingScope(source, job), readingPages);
  assert.equal(readingScope({ kind: "pdf", readingPages: null }, { guide: true }), undefined);
  for (const change of [{ readingPages: undefined }, { readingPages: { ...readingPages, first: 3 } },
    { guide: false }, { materialsOnly: true }, { recheck: true }, { objectiveSelection: {} }])
    assert.throws(() => readingScope(source, { ...job, ...change }), { code: "INVALID_CHECKPOINT" });
  assert.throws(() => readingScope({ ...source, readingPages: null }, job), { code: "INVALID_CHECKPOINT" });
});

test("an unseen page might introduce a key, so leading continuations never reach the guide or an exercise", async () => {
  const range = { first: 7, last: 8, total: 12 };
  const input = guideInput("src", await source("3. SECRET-A\n4. SECRET-B\n# Questions\n1. Which route is shorter?\n# Answers\n1. SECRET-C"), range);
  assert.doesNotMatch(JSON.stringify(guideWindows(input)), /SECRET/);
  assert.deepEqual(input.lines.map(l => l.part.text), ["1. Which route is shorter?"]);
  const [start, task, key] = assembleGuide(input, [{ sections: [section(1, "question")] }]);
  assert.equal(start.selected, false);
  assert.equal(start.startsMidSection, true);
  assert.equal(task.startsMidSection, undefined);
  assert.equal(key.startsMidSection, undefined);
  assert.equal(start.parts.length, 2);
  assert.ok(start.parts.every(p => p.visibility === "private"));
  assert.equal(task.selected, true);
  assert.equal(task.parts.length, 1);
  assert.equal(key.selected, false, "an omitted page may have the same question number");
  assert.doesNotMatch(JSON.stringify(task), /SECRET/);
  const continuation = guideInput("src", await source("SECRET-A\n2. SECRET-B"), range);
  assert.deepEqual(guideWindows(continuation), []);
  assert.deepEqual(assembleGuide(continuation, []).map(m => m.selected), [false]);
});

test("running key headings and private writing never reopen a solution as public study material", async () => {
  for (const header of ["Solutions continued", "Answers to exercises", "Facit kapitel 2", "My work",
    "Chapter 2 — Answer key (continued)", "Solutions for unit 4", "Mes réponses", "Respuestas a los ejercicios"]) {
    const text = await source("# " + header + "\n3. SECRET-A\n4. SECRET-B\n# Exercises\n1. Choose a rail line.");
    for (const range of [undefined, { first: 2, last: 2, total: 4 }]) {
      const input = guideInput("src", text, range);
      assert.deepEqual(input.lines.map(l => l.part.text), ["1. Choose a rail line."], header);
      assert.doesNotMatch(JSON.stringify(guideWindows(input)), /SECRET/);
    }
  }
  for (const header of ["Solutions in chemistry", "Key concepts", "Work and energy"]) {
    const text = await source("# " + header + "\nA short explanation.");
    assert.equal(guideInput("src", text).lines.length, 2);
  }
});

test("staff-only inserts remain protected even when the reader suggests ordinary text", async () => {
  for (const header of ["For the teacher", "Scoring guide: SECRET", "Instructor only", "Lärarhandledning",
    "Anhang 2 – Für Lehrkräfte", "Notas para los docentes", "Réservé au professeur", "Give two points for SECRET."]) {
    const text = await source("1. Describe the change in shape.\n" + header + "\n1. SECRET\n# Exercises\n2. Draw an alternative.");
    const input = guideInput("src", text);
    assert.deepEqual(input.lines.map(l => l.part.text), ["1. Describe the change in shape.", "2. Draw an alternative."], header);
    assert.doesNotMatch(JSON.stringify(guideWindows(input)), /SECRET/);
    const suggestions = text.map(({id}) => ({ segmentID:id, role:"reading", references:[] }));
    const items = interpretMaterial("src", text, suggestions);
    const secret = items.flatMap(m => m.parts).filter(p => p.text.includes("SECRET"));
    assert.ok(secret.length && secret.every(p => p.visibility === "answer"));
    assert.ok(items.some(m => m.parts.some(p => p.visibility === "open" && p.text.includes("alternative"))));
  }
  for (const title of ["Answer key questions about rivers", "A guide for teachers", "The instructor notes a change"]) {
    const input = guideInput("src", await source("# " + title + "\nDraw the new river path."));
    assert.equal(input.lines.length, 2, title);
  }
});

test("question headings over explanations are not independent tasks", async () => {
  const [chapter] = interpretMaterial("src", await source("## What is the median?\nIt is the middle value of an ordered set."));
  assert.equal(chapter.parts[0].reading.role, "heading");
  assert.equal(independent(chapter, chapter.parts), false);
  const [task] = await assemble("## Number sets\nFind the median of 8, 4 and 6.", [section(1, "question")]);
  assert.ok(independent(task, task.parts));
});

test("numbered labels before a long task do not displace the request or absorb the next key", async () => {
  const prompt = "Kläckte alla frön? Motivera ditt svar med två kontroller.";
  const data = "Tio frön per låda. ".repeat(22).trim();
  for (const text of [prompt, "Ge två skäl till varför lådorna behöver samma mängd vatten."]) {
    const [task] = await assemble("1. Växter i fönstret\n" + data + "\n" + text + "\n# Facit\n1. SECRET",
      [section(1, "assignment")]);
    assert.equal(readingFocus(task.parts,task.role).text,text);
    assert.equal(task.parts.at(-1).visibility,"answer");
    assert.equal(task.parts[0].role,"reading");
  }
});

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
    [section(1,"question"),section(3,"question")]);
  assert.equal(items.length,3);
  assert.equal(items[2].selected,false);
  assert.equal(items[2].role,"solution");
  assert.doesNotMatch(JSON.stringify(items.slice(0,2)), /SECRET/);
});

test("a single unnumbered task can own a protected key across a plain rule but not another sheet", async () => {
  for (const gap of ["---", "Another class", "--- another sheet ---"]) {
    const text = "Describe one way to check a date.\n" + gap + "\nFor the teacher\nAccept the SECRET method.";
    const items = await assemble(text, [section(1, "assignment"), section(2, "notice")]);
    const task = items[0], saved = items.filter(m => m.selected);
    assert.deepEqual(saved, [task]);
    assert.equal(task.parts.some(p => p.text.includes("SECRET")), gap === "---");
    const key = items.flatMap(m => m.parts).find(p => p.text.includes("SECRET"));
    assert.equal(key.visibility, "answer");
    assert.doesNotMatch(JSON.stringify(publicReading({ item: task, parts: task.parts })), /SECRET/);
  }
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

test("private, grading and hint columns govern the whole table before mapping, in any position", async () => {
  for (const [label, expected] of [["My work","private"],["Student response","private"],["Mina svar","private"],
    ["Teacher notes","answer"],["Marking scheme","answer"],["Barème","answer"],["Hints","hint"],["Clue","hint"]]) {
    for (const text of [
      "| Problem | **"+label+"** |\n| --- | --- |\n| 8 | SECRET |\n| 10 | SECRET |",
      label + "\tLocation\nSECRET\tValley\nSECRET\tForest",
    ]) {
      const passages = await source(text);
      const input = guideInput("src",passages);
      assert.deepEqual(guideWindows(input),[],label);
      for (const items of [interpretMaterial("src",passages),assembleGuide(input,[])]) {
        const hidden = items.flatMap(m => m.parts).filter(p => p.text.includes("SECRET"));
        assert.equal(hidden.length,2);
        assert.ok(hidden.every(p => p.visibility === expected),label);
        assert.doesNotMatch(JSON.stringify(items.map(m => m.title)),/SECRET/);
      }
    }
  }
  const mixed = await source("Problem\tAnswer\tMy work\n1\tX\tSECRET");
  assert.ok(interpretMaterial("src",mixed).flatMap(m => m.parts).every(p => p.visibility === "private"));
  const regular = guideInput("src",await source("Key observation\tResponse time\nA\t7 seconds\nB\t10 seconds"));
  assert.match(JSON.stringify(guideWindows(regular)),/10 seconds/);
  const ragged = guideInput("src",await source("| Site | My work |\n| --- | --- |\n| A | SECRET |\n| B | SECRET | 2 |\n# Next\nWater evaporates."));
  assert.doesNotMatch(JSON.stringify(guideWindows(ragged)), /SECRET/);
  assert.match(JSON.stringify(guideWindows(ragged)), /Water evaporates/);
});

test("a new guide section or an edit cannot make a partial table look complete", async () => {
  const text = "Place | Depth\n--- | ---\nWest | 10 m\nEast | 200 m\nWhich site is deeper?";
  const rows = await assemble(text,[section(1,"table"),section(3,"table"),section(4,"question",{needs:[3]})]);
  assert.equal(rows.length,2);
  const [table,exercise] = rows;
  assert.deepEqual(table.parts.map(p => p.text),["Place | Depth","West | 10 m","East | 200 m"]);
  assert.equal(exercise.links[0].targetID,table.id);
  assert.throws(() => reviseMaterial(rows,{id:table.id,splitAt:table.parts.at(-1).segmentID}), {code:"INVALID_SPLIT"});
  const [limited] = await assemble(text,[section(1,"table"),section(3,"solution"),section(4,"question")]);
  assert.ok(limited.missingContext && limited.issue);
  assert.doesNotMatch(JSON.stringify(publicReading({item:limited,parts:limited.parts})),/200 m/);
});

test("comparisons bind to exact evidence, notices are reviewable and doubtful groups stay flagged", async () => {
  const [notice,letter,record,task] = await assemble("Due Tuesday\nLetter by Sato\nEntry by Chan\nWhat can you conclude?",
    [section(1,"notice"),section(2,"account",{ author: "Sato", compare:[3] }),
      section(3,"account",{ author: "Ghost",checks:[{line:3,kind:"conflict"}] }),section(4,"question",{ needs:[2,3] })]);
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

test("numbering is rechecked after headings and prose become guide tasks", async () => {
  const reading = "# Quiz\n1. Calculate two plus two.\n# Quiz\n1. Name the coldest season.\n# Answer key\n1. Winter";
  const items = await assemble(reading, [section(1,"question"),section(3,"question")]);
  assert.equal(items.length, 3);
  assert.deepEqual(items.map(i => [i.selected, i.role]), [[true,"question"],[true,"question"],[false,"solution"]]);
  assert.doesNotMatch(JSON.stringify(items.slice(0,2)), /Winter/);
});

test("headings can supply a premise, and a labelled key stays with a unique prompt", async () => {
  const [task] = await assemble("# Two beads cost eight coins.\nHow much does one bead cost?\nAnswer: Four coins.", [section(1,"question")]);
  assert.deepEqual(task.parts.map(p => p.visibility), ["open","open","answer"]);
  const { parts } = publicReading({item: task, parts: task.parts});
  assert.equal(parts[0].reading.role, "heading");
  assert.match(parts[0].text, /eight coins/);
  assert.doesNotMatch(JSON.stringify(parts), /Four coins/);
});

test("the next clearly labelled question set closes a key, including non-English headings", async () => {
  for (const [heading, key] of [["Questions","Answer key"],["Pytania","Odpowiedzi"],["Exercices","Corrigé"],["问题","答案"]]) {
    const next = heading === "问题" ? "练习" : heading;
    const inbound = await source("# " + next + "\n1. Calculate 2 + 3.\n# " + key + "\n1. SECRET\n\n" + next + "\n2. Explain your method.");
    const input = guideInput("src", inbound);
    const [window] = guideWindows(input);
    assert.deepEqual(window.lines.map(p => p.text), ["1. Calculate 2 + 3.","2. Explain your method."]);
    assert.equal(window.lines[0].protectedAfter, true);
    assert.doesNotMatch(JSON.stringify(window), /SECRET/);
    const result = assembleGuide(input, [{ sections: [section(1,"question"),section(2,"question")] }]);
    assert.deepEqual(result.map(i => i.parts.map(p => p.visibility)), [["open","answer"], ["open"]]);
    assert.doesNotMatch(JSON.stringify(result[1]), /SECRET/);
  }
});

test("a protected calculation follows its explicit setup and keeps its continuation out of Tutor", () => {
  const input = guideInput("src", [
    ["heading", "Measuring a change", null],
    ["given", "Initial length is 2 cm.", "a"],
    ["solution", "SECRET", "a"],
    ["step", "FINAL", "c"],
    ["heading", "Another method", null],
    ["equation", "Estimate", "e"],
  ].map(([role, text, parentID], i) => ({ id: "abcdef"[i], text, page: 1, section: null,
    reading: { role, parentID, method: "vision", ...(i === 3 && { uncertainty: "SECRET changed sign here" }) } })));
  const [window] = guideWindows(input);
  assert.doesNotMatch(JSON.stringify(window), /SECRET|FINAL/);
  const next = window.lines.find(l => l.text === "Another method").n;
  const [one,two] = assembleGuide(input, [{ sections: [section(1,"example"),section(next,"example")] }]);
  assert.deepEqual(one.parts.map(p => p.segmentID), ["a","b","c","d"]);
  assert.equal(one.issue, "Check the supplied solution before relying on it.");
  assert.deepEqual(two.parts.map(p => p.segmentID), ["e","f"]);
  assert.equal(two.issue, null);
  assert.doesNotMatch(JSON.stringify(publicReading({ item: one, parts: one.parts })), /SECRET|FINAL/);
});

test("a solution section can explicitly identify its worked example and preserve a run of steps", async () => {
  const [one,two] = await assemble("Schematic A\nFirst setup.\nA supplied value.\nA supplied result.\nSecond setup.", [
    section(1,"example"),section(3,"solution",{needs:[2]}),section(5,"example"),
  ]);
  assert.deepEqual(one.parts.map(p => p.visibility), ["open","open","answer","answer"]);
  assert.equal(two.parts.length, 1);
});

test("the calculation on a table stays folded beside the cited display, never guessed from a nearby heading", async () => {
  const rows = "# Observations\n| Site | Change |\n| --- | --- |\n| West | 3 |\n| East | 4 |\n";
  const example = "## Worked example\nSECRET explanation.";
  const link = (needs, before = "") => assemble(rows+before+example,
    [section(1,"table"),...(before ? [section(5,"reading")] : []),section(before ? 6 : 5,"solution",{needs})]);
  const [table, extra] = await link([2]);
  assert.equal(extra,undefined);
  assert.equal(table.parts.at(-1).visibility,"answer");
  assert.doesNotMatch(JSON.stringify(publicReading({item:table,parts:table.parts})),/SECRET/);
  for (const needs of [[],[1],[3],[2,4]]) assert.equal((await link(needs)).at(-1).selected,false);
  assert.equal((await link([2],"A separate setup.\n")).at(-1).selected,false);
  const numbered = await assemble(rows+"2. SECRET",[section(1,"table"),section(5,"solution",{needs:[2]})]);
  assert.equal(numbered.at(-1).selected,false);
});

test("reconcile visual givens and consecutive written steps with their specific setup under a shared heading", () => {
  const source = [
    ["heading","Results", null],
    ["body","Here is one method.","a"],
    ["given","A sample of ten.","a"],
    ["solution","SECRET calculation","a"],
    ["step","SECRET result","d"],
    ["heading","A new method",null],
    ["figure","[figure]","f"],
    ["equation","x = ?","f"],
    ["equation","x = 2h","f"],
    ["equation","x = 4","f"],
    ["body","Compare cases.","f"],
  ].map(([role,text,parentID],i) => ({ id:"abcdefghijk"[i], text, page:1, section:null,
    reading:{role,method:"vision",parentID} }));
  const run = (parts, scope) => {
    const input = guideInput("src",parts,scope);
    const plan = { sections:[section(1,"reference"),section(3,"example"),section(4,"question"),section(7,"reading")] };
    checkGuide(guideWindows(input)[0],plan);
    return assembleGuide(input,[plan]);
  };
  const items = run(source);
  const ids = items => items.filter(i => i.selected).map(i => i.parts.map(p => p.segmentID).join(""));
  assert.deepEqual(ids(items),["ab","cde","fghij","k"]);
  const view = items.map(item=>publicReading({item,parts:item.parts}));
  assert.doesNotMatch(JSON.stringify(view),/SECRET|2h|x = 4/);
  for (const change of [{ text:"1. SECRET" }, { page:2 }, { reading:{role:"solution",parentID:null,method:"vision"} }]) {
    const changed = structuredClone(source);
    Object.assign(changed[3],change);
    assert.ok(!ids(run(changed)).join("").includes("d"));
  }
  assert.ok(!ids(run(source,{first:1,last:1,total:2})).join("").includes("d"));
});

test("a guide can point to an exact concept and an uncertain line, never introduce a new claim", async () => {
  const original = "A method.\nDiffusion moves particles.\nMaybe it always stops.";
  const settings = { focus: {line:2,phrase:"Diffusion"}, checks: [{line:3,kind:"condition"}] };
  const [item] = await assemble(original,[section(1,"reading", settings)]);
  assert.equal(item.parts[1].focus,"Diffusion");
  assert.equal(item.parts[0].concern, undefined);
  const delivered = publicReading({ item, parts:item.parts });
  assert.equal(readingFocus(delivered.parts, delivered.item.role).text,"Diffusion moves particles.");
  assert.match(delivered.parts[2].concern,/condition/);
  const [ignored] = await assemble(original,[section(1,"reading",{focus:{line:2,phrase:"Unsupported detail"}})]);
  assert.ok(ignored.parts.every(p => !p.focus));
  const [task] = await assemble(original,[section(1,"assignment", settings)]);
  assert.ok(task.parts.every(p => !p.focus));
  await assert.rejects(assemble(original,[section(1,"reading", settings),section(3,"reading")]),{code:"INVALID_GUIDE"});
  reviseMaterial([item], { id:item.id, corrections:[{segmentID:item.parts[1].segmentID,text:"Different wording."}] });
  assert.doesNotMatch(JSON.stringify(publicReading({ item, parts:item.parts })),/Diffusion/);
});

test("a shared header cannot grant a numbered key to the first of two tasks", async () => {
  const [one, two, key] = await assemble("# A shared quiz\n1. Describe a gate.\n1. Describe a season.\n1. Answer: Winter", [
    section(1,"assignment"), section(3,"assignment"),
  ]);
  assert.equal(one.parts[0].role, "reading");
  assert.doesNotMatch(JSON.stringify([one, two]), /Winter/);
  assert.equal(key.selected, false);
  assert.equal(key.parts[0].visibility,"answer");
});

test("checking an editorial warning leaves source uncertainty and protected work intact", async () => {
  const [item] = await assemble("Convert carefully.\nThe rate always increases.\nUnclear symbol.", [
    section(1,"reading",{ focus:{line:1, phrase:"Convert"}, checks:[{line:2,kind:"condition"}] }),
  ]);
  item.parts[2].reading.uncertainty = "Illegible mark";
  item.parts[2].concern = "Illegible mark";
  reviseMaterial([item], {id:item.id,confirm:true, corrections:[{segmentID:item.parts[0].segmentID,text:"Convert once."}]});
  assert.equal(item.parts[1].concern, undefined);
  const approved = publicReading({item, parts:item.parts});
  assert.equal(approved.parts[0].focus, undefined);
  assert.equal(item.parts[0].focus, undefined);
  assert.match(approved.parts[2].concern, /original/);
  assert.doesNotMatch(JSON.stringify(approved), /Illegible/);
});

test("later examples under a shared heading retain their own worked calculations", () => {
  const input = guideInput("src",[
    ["heading","Three experiments",null],
    ["given","Observe a seed.","a"],
    ["body","Observe a leaf.","a"],
    ["equation","L = 2h","a"],
    ["step","2h = 5","a"],
    ["body","Observe a root.","a"],
    ["equation","R = 3","a"],
  ].map(([role, text, parentID], i) => ({ id:"abcdefg"[i], text, page:1, section:null,
    reading:{role, parentID, method:"vision"} })));
  const plan = { sections:[section(1,"example"),section(3,"example"),section(4,"solution",{needs:[3]}),
    section(6,"example"),section(7,"solution",{needs:[6]})] };
  checkGuide(guideWindows(input)[0], plan);
  const items = assembleGuide(input, [plan]);
  assert.deepEqual(items.map(i => i.parts.map(p=>p.segmentID)), [["a","b"],["c","d","e"],["f","g"]]);
  assert.deepEqual(items.map(i=>i.parts.filter(p=>p.visibility==="answer").length), [0,2,1]);
});

test("a nested worked illustration stays beside its reference without becoming an open answer", async () => {
  const original = "# Chapter 2\n## Change over time\n1. A rate is a ratio.\n   1. In ten days the rate would be two.";
  const [one] = await assemble(original,[section(1,"reference"),section(4,"solution",{needs:[3]})]);
  assert.match(one.collection,/Change over time/);
  assert.equal(one.parts[3].visibility,"answer");
  assert.doesNotMatch(JSON.stringify(publicReading({item:one,parts:one.parts})),/ten days/);
  const unrelated = await assemble(original,[section(1,"reference"),section(4,"solution",{needs:[1]})]);
  assert.equal(unrelated[1].selected,false);
});

test("omitted headings inside protected work do not publish their descendants or lend titles to siblings", async () => {
  const { interpretMaterial } = await import("../dist/material-reading.js");
  for (const kind of ["response","deleted","solution","blank"]) {
    const source = [
      ["r",kind,"[work]",null],
      ["h","heading","PRIVATE CAPTION","r"],
      ["inside","figure","SECRET","h"],
      ["other","figure","[figure]",null],
    ].map(([id,role,text,parentID])=>({id,text,page:1,section:null,reading:{method:"vision", role,parentID}}));
    for (const keepHeadings of [true,false]) {
      const items = interpretMaterial("src",source,[],keepHeadings);
      const parts = items.flatMap(m=>m.parts).filter(p=>p.visibility==="open");
      assert.ok(!parts.some(p=>["inside","h"].includes(p.segmentID)));
      assert.ok(parts.some(p=>p.segmentID==="other"));
      assert.ok(!items.some(m=>m.collection?.includes("PRIVATE")));
    }
    const windows = JSON.stringify(guideWindows(guideInput("src",source)));
    assert.doesNotMatch(windows, /SECRET|PRIVATE/);
    assert.match(windows,/\[figure\]/);
  }
});

test("marked or purely numeric handwritten responses cannot become ordinary diagram labels", () => {
  for (const [text,marks] of [["42","learner attempt circled in pencil"],["A","just an annotation"],["42",null],["x",null]]) {
    const source = [{ id:"f", text:"[figure]",page:1,section:null,
      reading:{ method:"vision", role:"figure", region:[100,100,500,500],parentID:null } },
    { id:"l",text,page:1,section:null,reading:{ method:"vision",role:"annotation",parentID:"f",
      region:[200,200,300,300], ...(marks && { marks }) } }];
    const input = guideInput("src",source);
    assert.equal(input.lines.some(l=>l.part.segmentID==="l"), text==="x");
  }
});
