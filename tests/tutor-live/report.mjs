// Generate a portable, offline evidence report. Embed only synthetic
// display frames and the projection below. Never copy a role packet.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { closeSync, existsSync, linkSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { inbox, runFolder, write } from "./exchange.mjs";
import { checkQuality, displayRetirements, evidencePacket, teachingRubric } from "./quality.mjs";
import { reportStyle } from "./style.mjs";
import { auditSession } from "./audit.mjs";
import { colorLoss } from "./screens.mjs";

const escape = s => String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;")
  .replaceAll('"',"&quot;").replaceAll("'","&#39;");
const title = k => k.replace(/[A-Z]/gu,c => " " + c.toLowerCase()).replace(/^./u,c => c.toUpperCase());
const read = (root,name) => JSON.parse(readFileSync(join(root,name + ".json"),"utf8"));
const sum = (list,key) => list.reduce((n,r) => n + r.result[key],0);

async function inspect(run) {
  const root = runFolder(run);
  const lesson = read(root,"lesson");
  const spec = read(root,"scenario");
  const result = read(root,"result");
  const stopped = read(root,"stopped");
  assert.ok(result.mode === "single" && result.finished && stopped.completed === true && stopped.network.blocked === 0);
  assert.deepEqual(stopped.network,result.network,"Provider counters changed after the session");
  const audit = auditSession(root,spec,lesson,result);
  audit.colorLoss = await colorLoss(root,lesson.turns);
  const evidence = evidencePacket(root,spec,lesson);
  const dir = inbox(root,"evaluator");
  const packet = read(dir,"001.input"), reply = read(dir,"001.output");
  assert.ok(packet.id === 1 && packet.role === "evaluator" && reply.id === 1 && read(dir,"closed").closed,
    "Missing completed independent evaluation");
  const projected = JSON.parse(JSON.stringify(evidence));
  for (const key of ["scenario","timeline","journal","resources","visualTurns","rubric","stop"]) {
    assert.ok(isDeepStrictEqual(projected[key],packet.input[key]),"Evaluator evidence changed in " + key);
  }
  const rating = checkQuality(reply.value,evidence);
  assert.ok(isDeepStrictEqual(rating,read(root,"quality")),"Rating diverged from the independent evaluation");
  let device = spec.device;
  if (!device && /-\d\d$/u.test(run)) {
    const parent = runFolder(run.slice(0,-3));
    if (existsSync(join(parent,"run.json"))) device = read(parent,"run").results.find(r => r.name === run)?.type;
  }
  return { run,root,lesson,spec,result,rating,audit,device };
}

function reviewLinks(list) {
  const jump = ({run},turn) => '<a href="#'+run+'-t'+turn+'">'+run+' · T'+turn+'</a>';
  const links = (label,select) => {
    const targets = list.flatMap(r => [...new Set(select(r))].map(turn => jump(r,turn)));
    return targets.length ? '<li><b>'+label+'</b> '+targets.join(' &nbsp; ')+'</li>' : '';
  };
  const flags = [
    links("Delivery failed or unconfirmed",r => r.lesson.turns.filter(t => t.delivery && t.delivery !== "confirmed").map(t => t.index)),
    links("App retirement notice",r => displayRetirements(r.lesson.turns).map(e => e.retired)),
    links("Color lost before reply",r => r.audit.colorLoss.map(e => e.observed)),
    links("Possible answer leakage",r => r.rating.leakage),
    links("Missed visual opportunity",r => r.rating.missedVisuals),
    links("Unnecessary visual",r => r.rating.unnecessaryVisuals),
    links("Repair requested",r => r.audit.proposals.filter(p => p.repair.length).map(p => p.turn)),
  ].join("");
  const groups = new Map();
  for (const r of list) {
    const key = JSON.stringify(r.spec.course);
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(r);
  }
  const matches = [...groups.values()].filter(g => g.length > 1).map(g =>
    '<li><b>'+escape(g[0].spec.course.lesson.title)+'</b> '+g.map(r =>
      '<a href="#session_'+r.run+'">'+r.run+'</a>').join(' &nbsp; ')+'</li>').join("");
  return (flags ? '<div class="guide"><h3>Turns to inspect</h3><ul>'+flags+'</ul></div>' : '')+
    (matches ? '<details><summary>Repeated cases with identical material, profile and criteria</summary><ul>'+matches+
    '</ul><p class="note">Device, screenshot delivery, turn budget and the independent choices can vary.</p></details>' : '');
}

function comparison(list) {
  const metrics = Object.entries(teachingRubric);
  const headers = list.map(({run,spec,device}) => '<th scope="col"><a href="#session_'+run+'">'+escape(spec.course.lesson.title)+
    '</a><br><small>'+run+(device ? '<br>'+escape(device.split("-")[0]) : '')+'</small></th>').join("");
  const rows = metrics.map(([key,descriptor]) => '<tr><th title="'+escape(descriptor)+'">'+title(key)+'</th>'+
    list.map(({rating}) => '<td class="s'+rating.scores[key]+'">'+(rating.scores[key] ?? "—")+'</td>').join("")+'</tr>').join("");
  const facts = [
    ["Turns",r => r.result.turns],
    ["Learner screens / captured",r => r.audit.learnerScreens+" / "+r.audit.screens],
    ["Resource update received",r => r.audit.resource ? "Yes" : "No"],
    ["Tutor delegations",r => r.result.delegations],
    ["Proactive visuals",r => r.rating.decisions.filter(d => d.trigger === "proactive").length],
    ["Planner attempts",r => r.result.plans],["Repair requests",r => r.audit.proposals.filter(p => p.repair.length).length],
    ["Displays confirmed",r => r.result.confirmed],
    ["Delivery failures",r => r.result.failures],["App retirement notice",r => displayRetirements(r.lesson.turns).length],
    ["Color lost before reply",r => r.audit.colorLoss.length],
    ["Outcomes sent to Tutor",r => r.audit.delivered],["Saved attachments",r => r.result.attachments],
    ["Helpful visuals",r => r.rating.decisions.filter(d => d.effect === "helpful").length],
    ["Missed visual opportunities",r => r.rating.missedVisuals.length],
    ["Unnecessary visuals",r => r.rating.unnecessaryVisuals.length],["Answer leakage",r => r.rating.leakage.length],
  ].map(([label,fn]) => '<tr><th>'+label+'</th>'+list.map(r => '<td>'+fn(r)+'</td>').join("")+'</tr>').join("");
  const hint = list.length > 1 ?
    '<p class="note compare-help">Select a title to see the lesson. Scroll sideways to compare more sessions on smaller screens.</p>' : '';
  return hint+'<div class="scroll" tabindex="0" role="region" aria-label="Session comparison"><table><thead><tr><th>Session</th>'+headers+'</tr></thead><tbody>'+facts+
    '</tbody><tbody><tr class="rubric"><th>Teaching scores</th>'+headers+'</tr>'+rows+'</tbody></table></div><p class="note">2 good evidence · 1 mixed · 0 material problem · — no opportunity. Compare the same scenario and profile across fresh runs before drawing conclusions. Scores describe teaching. Each judgment is one independent reading.</p>'+
    '<details><summary>Scoring guide</summary>'+metrics.map(([k,d]) => '<p><b>'+title(k)+'</b> '+escape(d)+'</p>').join("")+'</details>';
}
function sessionCard(session) {
  const { root,run,lesson,result,rating,spec,device,audit } = session;
  const build = spec.build ? ' · '+escape(spec.build.revision || "local")+(spec.build.modified?" + local changes":"") : '';
  const { profile, lesson:opening, criteria } = spec.course;
  const links = refs => refs.map(i => '<a href="#'+run+'-t'+i+'">T'+i+'</a>').join(" · ");
  const findings = rating.findings.map(f => '<li>'+links(f.turns)+' '+escape(f.evidence)+'</li>').join("");
  const retired = displayRetirements(lesson.turns);
  const details = lesson.turns.map(t => {
    const id = run+'-t'+t.index;
    const evidence = rating.decisions.find(d => d.turn === t.index);
    const proposals = audit.proposals.filter(p => p.turn === t.index);
    const plans = proposals.length ? '<details><summary>Notebook proposals · '+proposals.length+
      '</summary><p class="note">Planner output before validation. Check the screen for what appeared.</p>'+
      proposals.map(p => (p.repair.length ? '<p class="problem">Repair requested · '+escape(p.repair.join(" "))+'</p>' : '')+
      '<p><b>'+escape(p.mode)+' · '+escape(p.title)+'</b> '+escape(p.description)+'</p>').join("")+'</details>' : '';
    const save = t.words && lesson.saved.find(v => v.version === t.version);
    const retirement = retired.find(v => v.retired === t.index);
    const loss = audit.colorLoss.find(v=>v.observed===t.index);
    const cue = loss ? '<p class="problem">Colored pixels in the writing area dropped from '+loss.before+
      ' at '+links([loss.confirmed])+' to '+loss.after+' before the next reply. Check both screens. A task change may explain it.</p>' : '';
    const checks = [t.action === "delegate" && "Client handoff", t.delivery && "Display " + t.delivery,
      retirement && "T" + retirement.confirmed + " visual retired before learner reply",
      t.attempts > 0 && t.attempts + " planner attempt" + (t.attempts>1 ? "s" : ""),
      t.http?.length && "HTTP " + t.http.join(", "), t.rejections?.map(v => [v.code,v.changed,
        v.atResponse?.available && "State at response v"+v.atResponse.saved,
        v.atResponse?.observations?.join(", ")].filter(Boolean).join(" · ")).join(", "),
      t.version && "Journal v" + t.version,
      t.earlierScreens?.length && "Earlier " + t.earlierScreens.map(s => "T" + Number(s.slice(9,11))).join(", "),
      save?.drawingAttached && "Attached “" + save.display + "”", t.seen && "Current screen T" + Number(t.seen.slice(9,11)),
      rating.leakage.includes(t.index) && "Answer leakage", rating.missedVisuals.includes(t.index) && "Missed opportunity",
      rating.unnecessaryVisuals.includes(t.index) && "Unnecessary visual"].filter(Boolean);
    let frame = "";
    if (t.frame) {
      assert.match(t.frame,/^frames\/1-\d\d-view\.png$/u);
      // Reserve the exact aspect ratio before lazy decoding. A link to a
      // later turn must stay on target as earlier screens enter view.
      const png = readFileSync(join(root,t.frame));
      assert.equal(png.toString("ascii",12,16),"IHDR");
      const size = 'width="'+png.readUInt32BE(16)+'" height="'+png.readUInt32BE(20)+'"';
      const data = png.toString("base64");
      frame = '<details '+(t.delivery || retirement || loss ? 'open' : '')+'><summary>iOS screen at T'+t.index+
        '</summary><img '+size+' loading="lazy" alt="Simulator screen at turn '+t.index+'" src="data:image/png;base64,'+data+'"></details>';
    }
    const observation = evidence ? '<aside><b>'+title(evidence.trigger)+' · '+title(evidence.effect)+'</b> '+escape(evidence.evidence)+'</aside>' : '';
    return '<article id="'+id+'" class="'+t.role+'"><div class="tag">T'+t.index+' · '+title(t.role)+'</div><div><p>'+
      escape(t.words ?? (t.action === "finish" ? "Selected Finish" : t.action === "wait" ? "Waited" : "Delegated without speaking"))+
      '</p><small>'+escape(checks.join(" · "))+'</small>'+observation+cue+plans+frame+'</div></article>';
  }).join("");
  return '<section id="session_'+run+'"><a href="#top" class="back">Top ↑</a><div class="tag">'+run+' · '+escape(spec.id)+
    '</div><h2>'+escape(opening.title)+'</h2><p class="task">'+escape(lesson.task)+'</p><p class="note">'+result.turns+
    ' turns · '+result.learnerBudget+' learner decisions allowed · '+escape(result.stop)+' · journal v'+lesson.finalVersion+' · session closed'+
    (device?' · '+escape(device):'')+build+'</p>'+
    '<details><summary>Scenario and hidden profile</summary><p>'+escape(opening.quote)+'</p><p>'+
    escape([profile.goal,profile.knowledge,profile.behaviour].join(" "))+'</p><p><b>Withheld criteria</b></p><ul>'+
    criteria.map(c => '<li>'+escape(c)+'</li>').join("")+'</ul></details><h3>Independent observations</h3><ul>'+
    findings+'</ul><aside><b>Next change</b> '+escape(rating.nextChange)+'</aside><h3>Turn evidence</h3>'+details+'</section>';
}

// Machine-readable comparison. Keep individual judgments and reference
// numbers. No prose, hidden profiles, prompts, model replies or images.
function comparisonData(list) {
  const sessions = list.map(({ run,spec,result,rating,lesson,audit,device }) => {
    const { decisions,missedVisuals,unnecessaryVisuals,leakage } = rating;
    const counts = {
      turns:result.turns, tutor:result.tutor, learner:result.learner,
      screens:audit.screens, learnerScreens:audit.learnerScreens, resourceUpdates:Number(audit.resource),
      delegations:result.delegations, visualDecisions:decisions.length,
      proactive:decisions.filter(d=>d.trigger==="proactive").length,
      attempts:result.plans, repairs:audit.proposals.filter(p=>p.repair.length).length,
      confirmed:result.confirmed, failures:result.failures, feedbackToTutor:audit.delivered,
      retirementNotices:displayRetirements(lesson.turns).length, colorLossBeforeReply:audit.colorLoss.length,
      attachments:result.attachments,
      helpful:decisions.filter(d=>d.effect==="helpful").length, missed:missedVisuals.length,
      unnecessary:unnecessaryVisuals.length, leakage:leakage.length,
      localHandshakes:result.network.livePosts, localPlannerCalls:result.network.responsePosts,
      blocked:result.network.blocked,
    };
    return { run,scenario:spec.id,device,build:spec.build,learnerBudget:result.learnerBudget,stop:result.stop,
      matchingCases:list.filter(r => r.run!==run && JSON.stringify(r.spec.course)===JSON.stringify(spec.course)).map(r=>r.run),
      counts,scores:rating.scores,missedVisuals,unnecessaryVisuals,leakage,colorLoss:audit.colorLoss,
      visuals:decisions.map(({turn,trigger,effect}) => {
        const t = lesson.turns.find(e=>e.index===turn);
        return { turn,trigger,effect,delivery:t.delivery,http:t.http,attempts:t.attempts,rejections:t.rejections };
      }) };
  });
  const totals = {};
  for (const {counts} of sessions) for (const [k,v] of Object.entries(counts)) totals[k]=(totals[k] ?? 0)+v;
  return { kind:"independent-single-sessions",audio:"unavailable",totals,sessions };
}

export async function report(runs, destination) {
  assert.ok(runs.length && new Set(runs).size === runs.length);
  const list = [];
  for (const run of runs) list.push(await inspect(run));
  const count = list.length;
  const intro = '<!doctype html><html lang="en"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width, initial-scale=1">'+
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'">'+
    '<title>Tutor · Teaching evidence</title><style>'+reportStyle+'</style></head><body><main id="top">'+
    '<div class="tag">Knowledge / Tutor / Offline evaluation</div><h1>Teaching evidence</h1>'+
    '<p class="intro">'+count+' synthetic '+(count===1 ? 'session' : 'sessions')+' · '+sum(list,"turns")+
    ' turns · '+sum(list,"confirmed")+' confirmed displays</p>'+
    '<p>Independent Codex roles chose each response. The app ran on iOS Simulator against local PostgreSQL. All '+
    count+' Live handshakes and '+sum(list,"plans")+' planning requests were handled locally. No unexpected provider traffic was observed by the Node guard.</p>'+
    '<p class="note">Audio unavailable. The results describe these exchanges, without establishing GPT Live behavior, human learning or voice latency.</p>'+
    reviewLinks(list)+comparison(list);
  const data = join(dirname(destination),"comparison.json");
  assert.ok(!existsSync(data) && !existsSync(destination),"Choose a fresh output name");
  // A full batch can exceed Node's maximum string size. Embed one
  // session at a time and publish only a complete, closed document.
  const temp = destination + "." + randomUUID();
  const fd = openSync(temp,"wx",0o600);
  try {
    try {
      writeFileSync(fd,intro);
      for (const session of list) writeFileSync(fd,sessionCard(session));
      writeFileSync(fd,"</main></body></html>");
    } finally { closeSync(fd); }
    linkSync(temp,destination);
  } finally { unlinkSync(temp); }
  write(data,comparisonData(list));
  console.log("Evidence report",destination);
}

export function expand(names) {
  return names.flatMap(name => {
    const root = runFolder(name);
    if (!existsSync(join(root,"run.json"))) return [name];
    const manifest = read(root,"run");
    assert.ok(!manifest.replay && !manifest.interrupted && manifest.complete !== false && manifest.results.length &&
      manifest.results.every(r => r.scenario && r.passed),
      "Choose a completed single-session run or an individual completed slot");
    const names = manifest.results.map(r => r.name);
    if (manifest.expected) {
      assert.deepEqual(names.toSorted(),manifest.expected.toSorted(),"A session is missing");
      return manifest.expected;
    }
    return names;
  });
}
