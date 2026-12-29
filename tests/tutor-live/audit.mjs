// Reconcile the independent decisions, actual screen handoffs and saved
// turns. A completed script or a positive teaching judgment alone is not
// evidence that the lesson ran through the app.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, realpathSync } from "node:fs";
import { basename, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { courseInput } from "./course-input.mjs";
import { planTurn } from "./dynamics.mjs";
import { inbox } from "./exchange.mjs";
import { inkAction, receipt as inkReceipt } from "./ink.mjs";
import { labConfig, strategies } from "./lab.mjs";
import { createLearnerState } from "./learner-state.mjs";

const load = path => JSON.parse(readFileSync(path,"utf8"));
const stem = i => String(i).padStart(3,"0");

// Keep the role's original decision for attribution. Only the caption
// delivered by the transport can become shared speech or journal evidence.
const heard = turn => turn.dynamics ? turn.dynamics.heard.trim() : turn.words;

function checkScreen(path) {
  const bytes = readFileSync(path);
  assert.equal(bytes.subarray(0,8).toString("hex"),"89504e470d0a1a0a","Expected a PNG screen");
}

function checkTransport(t, transcript, sent, config) {
  if (!config || !(t.words || t.action === "wait")) {
    assert.equal(t.dynamics,undefined);
    return sent;
  }
  const words = t.words && transcript.at(-1)?.role === t.role ? " " + t.words : t.words;
  const role = t.role === "tutor" ? "tutor" : "student";
  const plan = planTurn(sent,{role,words,index:t.index,history:transcript},config);
  // Wall clock observations vary but every packet, drop, retransmission,
  // pause and scheduled offset must follow the configured seed.
  const planned = value => JSON.parse(JSON.stringify(value,(k,v) => k === "elapsedMs" ? undefined : v));
  assert.ok(t.dynamics && isDeepStrictEqual(planned(t.dynamics),planned(plan)),"Caption trace diverged");
  assert.equal(t.startMs,plan.startMs);
  assert.equal(t.endMs,plan.endMs);
  return plan.nextSent;
}

function checkInk(t,value,ids,wasSharing) {
  const { observation,...choice } = value;
  inkAction.parse(choice);
  assert.ok(t.frame,"Missing learner ink screen");
  assert.deepEqual(t.strokes,value.strokes);
  assert.deepEqual(t.box,value.box);
  const {id,before,after,sharing} = inkReceipt.parse(t.ink);
  assert.ok(!ids.has(id),"Reused ink receipt");
  ids.add(id);
  if (t.action === "ink") assert.equal(after,before+t.strokes.length);
  if (t.action === "erase") assert.ok(after < before);
  if (t.action === "clear") assert.equal(after,0);
  if (t.action === "share" || t.action === "unshare") {
    assert.equal(before,after);
    assert.equal(sharing,t.action === "share");
  } else assert.ok(!sharing || wasSharing,"Private ink shared without permission");
  return sharing;
}

// Production may combine consecutive captions from the same speaker.
// Check the words and ownership at each committed boundary. Timestamps,
// empty delegations and waits are not spoken dialogue.
function checkJournal(lesson) {
  const spoken = lesson.turns.filter(heard);
  const normalize = s => s.normalize("NFC").trim().replace(/\s+/gu," ");
  let consumed = 0;
  for (const m of lesson.journal) {
    const start = consumed;
    while (spoken[consumed]?.version <= m.version) consumed++;
    const group = spoken.slice(start,consumed);
    // A later transcript correction (e.g. marking overlapped speech
    // uncertain) can revise the same row between two lab decisions.
    const committed = group.at(-1);
    assert.ok(committed && (committed.version === m.version ||
      (committed.dynamics && m.version > committed.version &&
       lesson.saved.some(r=>r.version === m.version && r.action === "live"))),"Unexpected journal entry");
    assert.ok(group.every(t => (t.role === "learner" ? "student" : "tutor") === m.role),
      "Journal speaker changed");
    assert.equal(normalize(m.text),normalize(group.map(heard).join(" ")),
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
  if (spec.course.import) {
    root = realpathSync(root);
    const { task,digest,originals,responsePosts,pinned } = lesson.imported;
    assert.ok(spec.lab && task && task === lesson.task && originals.length);
    for (const hash of [digest,...originals]) assert.match(hash,/^[a-f0-9]{64}$/u);
    for (const count of [responsePosts,pinned]) assert.ok(Number.isSafeInteger(count) && count >= 0);
  } else assert.equal(lesson.imported,undefined);
  assert.equal(network.responsePosts,lesson.attempts.length + (lesson.imported?.responsePosts ?? 0));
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
  const lab = spec.lab && labConfig.parse(spec.lab);
  const memory = lab && createLearnerState(spec.course.profile,lab.seed,!!lab.includeEditSpeech);
  const tutorViews = [];
  const inkIds = new Set();
  let sharing = false, sent = 0;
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
    sent = checkTransport(t,transcript,sent,lab?.dynamics);
    assert.ok(!Object.hasOwn(t,"observation"),"Private observation in lesson");
    if (t.role === "learner") {
      if (counts.learner === 1) assert.deepEqual(input.profile,spec.course.profile);
      assert.ok(!input.instructions && !input.updates && !input.rubric && !input.sharedPage);
      assert.equal(view(input.screenshot),current);
      assert.equal(t.seen,current);
      if (memory) {
        assert.ok(isDeepStrictEqual(input.state,memory.prompt()),"Learner received a different private state");
        memory.record({...t,transcript},value.observation);
      }
      if (!["say","wait","finish"].includes(t.action)) {
        assert.ok(memory && input.inkFormat && spec.device.startsWith("iPad"));
        sharing = checkInk(t,value,inkIds,sharing);
      } else assert.equal(t.ink,undefined);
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
      assert.ok(!input.profile && !input.rubric && !input.criteria && !input.state && !input.observation);
      assert.equal(input.strategy,lab && counts[role] === 1 ? strategies[lab.strategy] : undefined);
      assert.equal(t.ink,undefined);
      if (sharing && !input.sharedPage && input.updates.some(u=>/Sharing stopped/u.test(u.text))) sharing = false;
      assert.equal(input.sharedPage,sharing ? join(root,"shared",t.index+".png") : undefined,
        "Tutor page disagrees with sharing receipt");
      if (input.sharedPage) {
        checkScreen(input.sharedPage);
        tutorViews.push(t.index);
      }
      if (counts[role] === 1) {
        assert.equal(input.instructions,lesson.opening.instructions);
        assert.deepEqual(input.input,spec.course.import ? courseInput(root,lesson.opening.input) : lesson.opening.input);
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
    const words = heard(t);
    if (words) transcript.push({role:t.role,words});
    else if (t.action === "wait") transcript.push({role:t.role,action:"wait"});
    if (t.frame) {
      assert.equal(t.frame,"frames/1-" + String(t.index).padStart(2,"0") + "-view.png");
      checkScreen(join(root,t.frame));
      rendered.add(t.frame);
      current = t.frame;
      pending.push(t.frame);
    }
    if (words) {
      assert.ok(t.version > previousVersion && lesson.saved.some(v => v.version === t.version),
        "Spoken turn has no new journal version");
    }
    if (t.version) previousVersion = t.version;
    for (let j=0;j<t.attempts;j++) {
      const plan = packet("planner-1");
      assert.ok(plan.input.instructions && plan.input.schema && plan.input.input && !plan.input.profile && !plan.input.state);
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
  if (memory) {
    assert.ok(isDeepStrictEqual(load(join(root,"learner-state.json")),memory.snapshot()),"Private trajectory diverged");
    // This one post-session reply is intentionally outside both the turn
    // budget and the saved journal. No key, hints or screen are allowed.
    const { input,value } = packet("learner");
    assert.equal(input.kind,"transfer");
    assert.equal(input.prompt,spec.course.resource.transfer.prompt);
    assert.deepEqual(Object.keys(input).sort(),["format","kind","prompt"]);
    assert.ok(value.action === "say" || value.action === "finish");
    const { transfer } = load(join(root,"panel.json"));
    assert.equal(transfer.prompt,input.prompt);
    assert.deepEqual(transfer.response,value,"Transfer reply diverged");
  }
  for (const [role,count] of Object.entries(counts)) {
    const files = readdirSync(inbox(root,role));
    assert.equal(load(join(inbox(root,role),"closed.json")).closed,true,"A participant is still active");
    for (const suffix of [".input.json",".output.json"]) assert.equal(files.filter(f => f.endsWith(suffix)).length,count);
  }
  return { ...(tutorViews.length && {tutorViews}), screens:rendered.size, learnerScreens:shared.size, proposals, delivered,
    resource:lesson.context.slice(0,cursor).some(u => u.text.includes("availableResource")) };
}
