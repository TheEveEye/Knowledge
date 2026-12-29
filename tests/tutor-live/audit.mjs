// Reconcile the independent decisions, actual screen handoffs and saved
// turns. A completed script or a positive teaching judgment alone is not
// evidence that the lesson ran through the app.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { inbox } from "./exchange.mjs";

const load = path => JSON.parse(readFileSync(path,"utf8"));
const stem = i => String(i).padStart(3,"0");

// Production may combine consecutive captions from the same speaker.
// Check the words and ownership at each committed boundary. Timestamps,
// empty delegations and waits are not spoken dialogue.
function checkJournal(lesson) {
  const spoken = lesson.turns.filter(t => t.words);
  const normalize = s => s.normalize("NFC").trim().replace(/\s+/gu," ");
  let consumed = 0;
  for (const m of lesson.journal) {
    const start = consumed;
    while (spoken[consumed]?.version <= m.version) consumed++;
    const group = spoken.slice(start,consumed);
    assert.ok(group.length && group.at(-1).version === m.version,"Unexpected journal entry");
    assert.ok(group.every(t => (t.role === "learner" ? "student" : "tutor") === m.role),
      "Journal speaker changed");
    assert.equal(normalize(m.text),normalize(group.map(t => t.words).join(" ")),
      "Saved dialogue diverged from the participant responses at version " + m.version);
  }
  assert.equal(consumed,spoken.length,"Dialogue missing from the journal");
}

export function auditSession(root, spec, lesson, result) {
  const { network } = result;
  const view = path => {
    const frame = "frames/" + basename(path);
    assert.ok(path === join(root,frame),"Learner screen came from another slot");
    return frame;
  };
  assert.ok(result.mode === "single" && result.finished && lesson.finished && lesson.shutdown);
  assert.equal(result.scenario,spec.id);
  assert.equal(result.audio,"unavailable");
  assert.equal(network.blocked,0);
  assert.equal(network.loopbackListens,1);
  assert.ok(network.postgresConnectAttempts > 0);
  assert.equal(network.livePosts,1);
  assert.equal(network.responsePosts,lesson.attempts.length);
  assert.equal(result.turns,lesson.turns.length);
  assert.equal(result.plans,lesson.attempts.length);
  assert.equal(result.stop,lesson.stopReason);
  assert.equal(result.delegations,lesson.turns.filter(t=>t.action==="delegate").length);
  assert.equal(result.confirmed,lesson.turns.filter(t=>t.delivery==="confirmed").length);
  assert.equal(result.failures,lesson.turns.filter(t=>t.delivery && t.delivery!=="confirmed").length);
  assert.ok(lesson.saved.every((v,i)=>v.version===lesson.initialVersion+i),"Missing or reordered journal version");
  assert.equal(result.attachments,lesson.saved.filter(v => v.drawingAttached).length);
  assert.equal(lesson.saved.at(-1)?.action,"finish");
  assert.equal(lesson.saved.at(-1)?.version,lesson.finalVersion);
  assert.ok(lesson.journal.some(m => m.role === "student"));
  const counts = { "tutor-1":0,learner:0,"planner-1":0 };
  const rendered = new Set(), shared = new Set(), proposals = [];
  const packet = role => {
    const id = ++counts[role], path = join(inbox(root,role),stem(id));
    const input = load(path + ".input.json"), reply = load(path + ".output.json");
    assert.ok(input.id === id && input.role === role && reply.id === id);
    return { input:input.input, value:reply.value };
  };
  const transcript = [];
  let pending = [], current, previousVersion = lesson.initialVersion;
  let cursor = 0, receipt, delivered = 0;
  for (const [i,t] of lesson.turns.entries()) {
    assert.equal(t.index,i+1);
    assert.ok(["tutor","learner"].includes(t.role));
    const role = t.role === "tutor" ? "tutor-1" : "learner";
    const { input, value } = packet(role);
    assert.deepEqual(input.transcript,transcript,"Participant history diverged from actual speech");
    assert.equal(value.action,t.action);
    assert.equal(value.words,t.words);
    if (t.role === "learner") {
      if (counts.learner === 1) assert.deepEqual(input.profile,spec.course.profile);
      assert.ok(!input.instructions && !input.updates && !input.rubric);
      assert.equal(view(input.screenshot),current);
      assert.equal(t.seen,current);
      const earlier = (input.earlierScreens ?? []).map(view);
      assert.deepEqual(earlier,t.earlierScreens ?? []);
      if (spec.batch || input.earlierScreens) assert.deepEqual(earlier,pending.slice(0,-1),
        "Intermediate screen omitted or out of order");
      for (const frame of [...earlier,current]) {
        assert.ok(rendered.has(frame),"Learner was offered an unobserved screen");
        shared.add(frame);
      }
      pending = [];
    } else {
      assert.ok(!input.profile && !input.rubric && !input.criteria);
      if (counts[role] === 1) {
        assert.equal(input.instructions,lesson.opening.instructions);
        assert.deepEqual(input.input,lesson.opening.input);
      }
      assert.deepEqual(input.updates,lesson.context.slice(cursor,cursor+input.updates.length),
        "Tutor received different updates from the Live channel");
      cursor += input.updates.length;
      if (receipt) {
        const match = input.updates.some(u => receipt === "confirmed" ? /^(?:Drawing visible|Current visual confirmed)/u.test(u.text)
          : receipt === "failed" ? /^No new visual appeared/u.test(u.text) : /^Display unconfirmed/u.test(u.text));
        assert.ok(match,"Tutor did not receive the display outcome on its next decision");
        delivered++;
        receipt = undefined;
      }
      assert.ok(t.frame,"Tutor turn missing a simulator frame");
    }
    if (t.delivery) {
      assert.ok(t.frame,"A visual outcome requires a screen");
      receipt = t.delivery;
    }
    if (t.words) transcript.push({role:t.role,words:t.words});
    else if (t.action === "wait") transcript.push({role:t.role,action:"wait"});
    if (t.frame) {
      assert.equal(t.frame,"frames/1-" + String(t.index).padStart(2,"0") + "-view.png");
      const bytes = readFileSync(join(root,t.frame));
      assert.equal(bytes.subarray(0,8).toString("hex"),"89504e470d0a1a0a","Expected a PNG screen");
      rendered.add(t.frame);
      current = t.frame;
      pending.push(t.frame);
    }
    if (t.words) {
      assert.ok(t.version > previousVersion && lesson.saved.some(v => v.version === t.version),
        "Spoken turn has no new journal version");
    }
    if (t.version) previousVersion = t.version;
    for (let j=0;j<t.attempts;j++) {
      const plan = packet("planner-1");
      assert.ok(plan.input.instructions && plan.input.schema && plan.input.input && !plan.input.profile);
      assert.equal(plan.value.mode,lesson.attempts[counts["planner-1"]-1].mode);
      const issues = JSON.parse(plan.input.input[0].content).validationIssues;
      assert.ok(Array.isArray(issues) && issues.every(s => typeof s === "string"));
      const text = s => typeof s === "string" ? s.slice(0,600) : "";
      proposals.push({ turn:t.index, mode:text(plan.value.mode), title:text(plan.value.title),
        description:text(plan.value.description), repair:issues.map(text) });
    }
  }
  checkJournal(lesson);
  assert.equal(counts["tutor-1"],result.tutor);
  assert.equal(counts.learner,result.learner);
  assert.equal(counts["planner-1"],result.plans);
  for (const [role,count] of Object.entries(counts)) {
    const files = readdirSync(inbox(root,role));
    assert.ok(files.includes("closed.json"),"A participant is still active");
    for (const suffix of [".input.json",".output.json"]) assert.equal(files.filter(f => f.endsWith(suffix)).length,count);
  }
  return { screens:rendered.size, learnerScreens:shared.size, proposals, delivered,
    resource:lesson.context.slice(0,cursor).some(u => u.text.includes("availableResource")) };
}
