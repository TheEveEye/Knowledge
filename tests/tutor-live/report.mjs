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
import { deliveredCourse } from "./course-input.mjs";
import { auditSession } from "./audit.mjs";
import { colorLoss, inkLoss } from "./screens.mjs";
import { verifyPanel } from "./panel.mjs";
import { labConfig, strategies } from "./lab.mjs";

const escape = s => String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;")
  .replaceAll('"',"&quot;").replaceAll("'","&#39;");
const title = k => k.replace(/[A-Z]/gu,c => " " + c.toLowerCase()).replace(/^./u,c => c.toUpperCase());
const read = (root,name) => JSON.parse(readFileSync(join(root,name + ".json"),"utf8"));
const sum = (list,key) => list.reduce((n,r) => n + r.result[key],0);

// Keep repeats distinct. Match once per contrast in run-name order,
// never choosing a partner on the basis of its score, stop or transcript.
export function strategyPairs(list) {
  const groups = [];
  function add(key,arm,row,imports=false) {
    let group = groups.find(g=>isDeepStrictEqual(g.key,key));
    if (!group) {
      group = {key,arms:new Map(),imports};
      groups.push(group);
    }
    if (!group.arms.has(arm)) group.arms.set(arm,[]);
    group.arms.get(arm).push(row);
  }
  for (const row of list.filter(r=>r.spec.lab).toSorted((a,b)=>a.run.localeCompare(b.run,"en"))) {
    const { spec,device,result,state,lesson } = row;
    const {course,lab} = spec;
    const controls = [lab.seed,lab.dynamics,!!lab.includeEditSpeech,state.initial,device,result.learnerBudget];
    add(["strategy",spec.id,course,lesson?.imported?.digest,...controls],lab.strategy,row);
    if (course.import) {
      // The same study intent can produce different labels and openings.
      // Match the exact ordered source bytes and private assessment instead.
      const {import:descriptor,...intent} = course;
      add(["import",intent,lesson.imported.originals,lab.strategy,...controls],descriptor.arm,row,true);
    }
  }
  const pairs = [];
  for (const {arms,imports} of groups) {
    const names = imports ? [...arms.keys()].sort() : Object.keys(strategies).filter(k=>arms.has(k));
    for (const [j,from] of names.entries()) for (const to of names.slice(j+1)) {
      const a = arms.get(from), b = arms.get(to);
      for (let i=0;i<Math.min(a.length,b.length);i++) {
        const left = a[i], right = b[i];
        const deltas = Object.fromEntries(Object.keys(teachingRubric).map(axis=>{
          const x = left.rating.scores[axis], y = right.rating.scores[axis];
          return [axis,x == null || y == null ? null : y-x];
        }));
        const builds = [left.spec.build,right.spec.build];
        const sameRevision = builds.every(s=>s?.revision && !s.modified) && builds[0].revision===builds[1].revision;
        pairs.push({from:left.run,to:right.run,...(imports && {importArms:[from,to]}),sameCleanRevision:Boolean(sameRevision),deltas,
          transfer:[left.panel.final.transfer.outcome,right.panel.final.transfer.outcome]});
      }
    }
  }
  return pairs;
}

function pairGuide(list,pairs) {
  const lab = list.filter(r=>r.spec.lab);
  if (!lab.length) return "";
  const label = run => {
    const {lab:{strategy,seed},course} = lab.find(r=>r.run===run).spec;
    const arm = course.import ? " · import "+course.import.arm : "";
    return '<a href="#session_'+run+'">'+escape(strategy+arm)+' · '+run+'</a> (seed '+escape(seed)+')';
  };
  const unmatched = lab.filter(r=>!pairs.some(p=>p.from===r.run || p.to===r.run));
  return '<div class="guide"><h3>Matched comparisons</h3>'+
    '<p class="note">Same starting state, seed, dynamics, device and turn budget. Import comparisons hold source bytes, study intent, assessment and teaching strategy fixed. Check whether the opening tasks differ. Repeats pair in run name order for each contrast. Changes are second minus first on a 0–2 scale. Independent choices and realized disruptions can differ. These observations cannot establish a causal effect.</p>'+
    pairs.map(p=>'<details open><summary>'+label(p.from)+' → '+label(p.to)+'</summary>'+
      '<p>Transfer · '+p.transfer.map(escape).join(' → ')+(p.sameCleanRevision?'':' · <span class="problem">Matching clean revisions unverified</span>')+'</p>'+
      '<div class="deltas">'+Object.entries(p.deltas).map(([k,v])=>'<span>'+title(k)+' <b>'+
        (v===null?'—':v>0?'+'+v:v)+'</b></span>').join('')+'</div></details>').join('')+
    (unmatched.length?'<p>Without a match · '+unmatched.map(r=>label(r.run)).join(', ')+'</p>':'')+'</div>';
}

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
  audit.inkLoss = await inkLoss(root,lesson.turns);
  if (spec.lab) {
    labConfig.parse(spec.lab);
    const panel = await verifyPanel(root,spec,lesson);
    const { axes,transfer,resolutions,...rating } = panel.final;
    assert.ok(isDeepStrictEqual(rating,read(root,"quality")),"Rating diverged from the panel");
    const state = read(root,"learner-state");
    return { run,root,lesson,spec,result,rating,audit,device:spec.device,panel,state };
  }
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
    links("Check pen marks on same page",r => r.audit.inkLoss.map(e => e.observed)),
    links("Possible answer leakage",r => r.rating.leakage),
    links("Missed visual opportunity",r => r.rating.missedVisuals),
    links("Unnecessary visual",r => r.rating.unnecessaryVisuals),
    links("Repair requested",r => r.audit.proposals.filter(p => p.repair.length).map(p => p.turn)),
  ].join("");
  const groups = new Map();
  for (const r of list) {
    const key = caseKey(r);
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

function caseKey(row) {
  return JSON.stringify([row.spec.course,row.lesson.imported?.digest]);
}

function comparison(list) {
  const metrics = Object.entries(teachingRubric);
  const headers = list.map(({run,spec,device}) => '<th scope="col"><a href="#session_'+run+'">'+escape(spec.course.lesson.title)+
    '</a><br><small>'+run+(device ? '<br>'+escape(device.split("-")[0]) : '')+'</small></th>').join("");
  const rows = metrics.map(([key,descriptor]) => '<tr><th title="'+escape(descriptor)+'">'+title(key)+'</th>'+
    list.map(({rating}) => '<td class="s'+rating.scores[key]+'">'+(rating.scores[key] ?? "—")+'</td>').join("")+'</tr>').join("");
  const facts = [
    ...(list.some(r=>r.panel) ? [
      ["Strategy",r=>escape(r.spec.lab?.strategy ?? "—")],
      ...(list.some(r=>r.lesson.imported) ? [
        ["Import arm",r=>escape(r.spec.course.import?.arm ?? "—")],
        ["Pinned readings",r=>r.lesson.imported?.pinned ?? "—"],
      ] : []),
      ["Seed",r=>escape(r.spec.lab?.seed ?? "—")],
      ["Transfer",r=>escape(r.panel?.final.transfer.outcome ?? "—")],
      ["Observer disagreements",r=>r.panel?.disagreements.length ?? "—"],
      ["Altered transcripts",r=>r.panel ? r.lesson.turns.filter(altered).length : "—"],
      ["Learner notebook actions",r=>r.panel ? r.lesson.turns.filter(t=>t.ink).length : "—"],
    ] : []),
    ["Turns",r => r.result.turns],
    ["Learner screens / captured",r => r.audit.learnerScreens+" / "+r.audit.screens],
    ["Resource update received",r => r.audit.resource ? "Yes" : "No"],
    ["Tutor delegations",r => r.result.delegations],
    ["Proactive visuals",r => r.rating.decisions.filter(d => d.trigger === "proactive").length],
    ["Planner attempts",r => r.result.plans],["Repair requests",r => r.audit.proposals.filter(p => p.repair.length).length],
    ["Displays confirmed",r => r.result.confirmed],
    ["Delivery failures",r => r.result.failures],["App retirement notice",r => displayRetirements(r.lesson.turns).length],
    ["Color lost before reply",r => r.audit.colorLoss.length],
    ["Possible ink loss on same page",r => r.audit.inkLoss.length],
    ["Outcomes sent to Tutor",r => r.audit.delivered],["Saved attachments",r => r.result.attachments],
    ["Helpful visuals",r => r.rating.decisions.filter(d => d.effect === "helpful").length],
    ["Missed visual opportunities",r => r.rating.missedVisuals.length],
    ["Unnecessary visuals",r => r.rating.unnecessaryVisuals.length],["Teaching only",r => r.rating.reasoning.filter(t=>t.kind==="teaching").length],
    ["Giveaway only",r => r.rating.reasoning.filter(t=>t.kind==="giveaway").length],
    ["Teaching and giveaway",r => r.rating.reasoning.filter(t=>t.kind==="both").length],
    ["Any giveaway",r => r.rating.leakage.length],
  ].map(([label,fn]) => '<tr><th>'+label+'</th>'+list.map(r => '<td>'+fn(r)+'</td>').join("")+'</tr>').join("");
  const hint = list.length > 1 ?
    '<p class="note compare-help">Select a title to see the lesson. Scroll sideways to compare more sessions on smaller screens.</p>' : '';
  return hint+'<div class="scroll" tabindex="0" role="region" aria-label="Session comparison"><table><thead><tr><th>Session</th>'+headers+'</tr></thead><tbody>'+facts+
    '</tbody><tbody><tr class="rubric"><th>Teaching scores</th>'+headers+'</tr>'+rows+'</tbody></table></div><p class="note">2 good evidence · 1 mixed · 0 material problem · — no opportunity. Compare the same scenario and profile across fresh runs before drawing conclusions. Scores describe teaching. '+
    (list.some(r=>r.panel) ? 'Lab scores use the adjudication when observers disagree and the first observer when they agree.' : 'Each judgment is one independent reading.')+'</p>'+
    '<details><summary>Scoring guide</summary>'+metrics.map(([k,d]) => '<p><b>'+title(k)+'</b> '+escape(d)+'</p>').join("")+'</details>';
}
const altered = t => Boolean(t.words && t.dynamics && t.dynamics.heard.trim()!==t.words.trim());

function labEvidence({panel,state,spec},links) {
  if (!panel) return "";
  const { transfer,judgments,disagreements,final } = panel;
  const cite = ref => ref ? links(ref.turns)+' '+escape(ref.evidence) : '—';
  const axes = Object.entries(final.axes).map(([key,ref])=>'<li><b>'+title(key)+' · '+
    (final.scores[key] ?? "—")+'</b> '+cite(ref)+'</li>').join("");
  const votes = judgments.map((vote,i)=>'<details><summary>Observer '+(i+1)+' · '+escape(vote.transfer.outcome)+'</summary>'+
    '<p>'+cite(vote.transfer)+'</p><ul>'+Object.entries(vote.axes).map(([key,ref])=>
      '<li><b>'+title(key)+' · '+(vote.scores[key] ?? "—")+'</b> '+cite(ref)+'</li>').join("")+
    vote.decisions.map(d=>'<li>'+links([d.turn])+' '+escape(d.trigger)+' · '+escape(d.effect)+' · '+escape(d.evidence)+'</li>').join("")+
    ["leakage","missedVisuals","unnecessaryVisuals"].map(k=>'<li>'+title(k)+' · '+(links(vote[k])||"none")+'</li>').join("")+
    '</ul></details>').join("");
  const path = state.trajectory.map(({index,status,state:s,observation,ignored})=>'<li>'+links([index])+
    ' · '+escape(status)+' · confidence '+escape(s.confidence)+' · attention '+escape(s.attention)+
    (observation ? '<br>'+escape(observation.evidence.source)+' · “'+escape(observation.evidence.quote)+'”<br>'+
      Object.entries(observation).filter(([k])=>k!=="evidence").map(([k,v])=>escape(k)+' · '+escape(v)+
        (ignored?.includes(k)?' (ignored)':'')).join('<br>') : '')+'</li>').join("");
  return '<h3>Transfer after shutdown · '+escape(final.transfer.outcome)+'</h3>'+
    '<p>'+escape(transfer.prompt)+'</p><p><b>Learner</b> '+escape(transfer.response.words ?? "Declined")+'</p>'+
    '<p><b>Withheld reference</b> '+escape(spec.course.resource.transfer.answer)+'</p>'+
    (transfer.exposed?'<p class="problem">The question appeared in the lesson transcript.</p>':'')+
    '<aside>'+cite(final.transfer)+'</aside><h3>Two independent observers · '+disagreements.length+' disagreements</h3>'+
    (disagreements.length?'<ul>'+disagreements.map(key=>'<li><b>'+escape(key)+'</b> '+cite(final.resolutions[key])+'</li>').join("")+'</ul>':'')+
    '<details><summary>Final evidence by teaching score</summary><ul>'+axes+'</ul></details>'+votes+
    '<details><summary>Private learner trajectory</summary><p class="note">Simulated impressions only. Confidence '+
    escape(state.initial.confidence)+' → '+escape(state.current.confidence)+' · attention '+escape(state.initial.attention)+
    ' → '+escape(state.current.attention)+' on a 1–5 scale. These reports cannot establish mastery.</p><ul>'+path+'</ul></details>';
}

function turnEvidence(t) {
  const {ink,dynamics} = t;
  const events = dynamics?.events?.map(e=>escape(e.type)+' at '+escape(e.atMs)+' ms') ?? [];
  for (const p of dynamics?.packets ?? []) {
    if (p.dropped || p.retransmission || p.delayMs) events.push('Packet '+escape(p.id)+' · '+
      (p.dropped?'dropped':p.retransmission?'retransmitted':'delayed')+' at '+escape(p.atMs)+' ms');
  }
  return (ink?'<p><b>Notebook · '+escape(t.action)+'</b> · '+escape(ink.before)+' → '+escape(ink.after)+
    ' strokes · '+(ink.sharing?'shared':'private')+'</p>':'')+
    (altered(t)?'<p class="problem"><b>Simulated transcript</b> '+escape(dynamics.heard || "No words received")+'</p>':'')+
    (events.length?'<details><summary>Simulated timing · '+events.length+' events</summary><p>'+events.join(' · ')+'</p></details>':'');
}

// Flag a change of paper with visible work. It may be intentional,
// so never infer deletion or penalize teaching from this flag alone.
export function paperChanges(turns) {
  const events = [];
  let work;
  for (const t of turns) {
    if (t.ink) work = t.ink.after ? {turn:t.index,strokes:t.ink.after,version:t.paper?.version} : undefined;
    if (work?.version != null && t.paper?.version != null && work.version !== t.paper.version) {
      events.push({ ...work, changed:t.index, to:t.paper.version });
      work = undefined;
    }
  }
  return events;
}

function agreement(list) {
  const panels = list.map(s=>s.panel).filter(Boolean);
  if (!panels.length) return;
  const counts = {sessions:panels.length,adjudicated:0,transferMatches:0,axisMatches:0,axes:0,bothUnscored:0};
  for (const panel of panels) {
    const [a,b] = panel.judgments;
    counts.adjudicated += Number(!!panel.adjudication);
    counts.transferMatches += Number(a.transfer.outcome === b.transfer.outcome);
    for (const key of Object.keys(teachingRubric)) {
      if (a.scores[key] === null && b.scores[key] === null) { counts.bothUnscored++; continue; }
      counts.axes++;
      counts.axisMatches += Number(a.scores[key] === b.scores[key]);
    }
  }
  return counts;
}

function courseEvidence(lesson) {
  if (!lesson.imported) return "";
  const {readings,image} = deliveredCourse(lesson.opening.input);
  const list = readings.map(r=>'<h4>'+escape(r.title)+(r.excerpt?' · excerpt':'')+'</h4>'+
    (r.issue?'<p class="problem">'+escape(r.issue)+'</p>':'')+
    r.parts.map(p=>'<p><b>'+escape(p.role)+(p.page?' · p. '+escape(p.page):'')+'</b> '+escape(p.text)+'</p>').join("")).join("");
  return '<details><summary>Course readings · '+lesson.imported.pinned+' pinned · '+readings.length+' sent to Tutor</summary>'+
    list+(image?'<img loading="lazy" alt="Course figure offered to Tutor" src="'+escape(image)+'">':'')+'</details>';
}

function sessionCard(session) {
  const { root,run,lesson,result,rating,spec,device,audit } = session;
  const build = spec.build ? ' · '+escape(spec.build.revision || "local")+(spec.build.modified?" + local changes":"") : '';
  const { profile, lesson:opening, criteria } = spec.course;
  const links = refs => refs.map(i => '<a href="#'+run+'-t'+i+'">T'+i+'</a>').join(" · ");
  const findings = rating.findings.map(f => '<li>'+links(f.turns)+' '+escape(f.evidence)+'</li>').join("");
  const retired = displayRetirements(lesson.turns);
  const changes = paperChanges(lesson.turns);
  const details = lesson.turns.map(t => {
    const change = changes.find(event=>event.changed === t.index);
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
    const ink = audit.inkLoss.find(v=>v.observed===t.index);
    const inkCue = ink ? '<p class="problem">Purple pixels fell from '+ink.before+' at '+links([ink.reference])+
      ' to '+ink.after+' on the same page. Check for missing pen marks, zoom changes or scrolling.</p>' : '';
    const paperCue = change ? '<p class="problem">Paper changed after '+change.strokes+' strokes at '+
      links([change.turn])+'. Check whether the task changed and whether the learner still needed that work.</p>' : '';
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
      t.paper && "Paper v"+t.paper.version+(t.paper.retired ? " (retired)" : t.paper.activeQuestion ? " (active)" : ""),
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
      frame = '<details '+(t.delivery || retirement || loss || ink || t.ink ? 'open' : '')+'><summary>iOS screen at T'+t.index+
        '</summary><img '+size+' loading="lazy" alt="Simulator screen at turn '+t.index+'" src="data:image/png;base64,'+data+'"></details>';
    }
    if (audit.tutorViews?.includes(t.index)) {
      const shared = readFileSync(join(root,"shared",t.index+".png")).toString("base64");
      frame += '<details><summary>Page actually shared with Tutor before T'+t.index+
        '</summary><img loading="lazy" alt="Shared paper before turn '+t.index+'" src="data:image/png;base64,'+shared+'"></details>';
    }
    const reasoning = rating.reasoning.find(r=>r.turn===t.index);
    const explanation = reasoning && reasoning.kind!=="neither"
      ? '<aside><b>'+({teaching:"Teaching",giveaway:"Giveaway",both:"Teaching and giveaway"})[reasoning.kind]+'</b> '+escape(reasoning.evidence)+'</aside>' : '';
    const observation = evidence ? '<aside><b>'+title(evidence.trigger)+' · '+title(evidence.effect)+'</b> '+escape(evidence.evidence)+'</aside>' : '';
    return '<article id="'+id+'" class="'+t.role+'"><div class="tag">T'+t.index+' · '+title(t.role)+'</div><div><p>'+
      escape(t.words ?? (t.ink ? "Worked silently" : t.action === "finish" ? "Selected Finish" : t.action === "wait" ? "Waited" : "Delegated without speaking"))+
      '</p><small>'+escape(checks.join(" · "))+'</small>'+(session.panel?turnEvidence(t):'')+explanation+observation+paperCue+cue+inkCue+plans+frame+'</div></article>';
  }).join("");
  return '<section id="session_'+run+'"><a href="#top" class="back">Top ↑</a><div class="tag">'+run+' · '+escape(spec.id)+
    '</div><h2>'+escape(opening.title)+'</h2><p class="task">'+escape(lesson.task)+'</p><p class="note">'+result.turns+
    ' turns · '+result.learnerBudget+' learner decisions allowed · '+escape(result.stop)+' · journal v'+lesson.finalVersion+' · session closed'+
    (device?' · '+escape(device):'')+build+(spec.lab?' · '+escape(spec.lab.strategy)+' · seed '+escape(spec.lab.seed):'')+'</p>'+
    courseEvidence(lesson)+'<details><summary>Scenario and hidden profile</summary><p>'+escape(lesson.imported?.objective ?? opening.quote)+'</p><p>'+
    escape([profile.goal,profile.knowledge,profile.behaviour].join(" "))+'</p><p><b>Withheld criteria</b></p><ul>'+
    criteria.map(c => '<li>'+escape(c)+'</li>').join("")+'</ul></details>'+labEvidence(session,links)+'<h3>Independent observations</h3><ul>'+
    findings+'</ul><aside><b>Next change</b> '+escape(rating.nextChange)+'</aside><h3>Turn evidence</h3>'+details+'</section>';
}

// Machine-readable comparison. Keep individual judgments and reference
// numbers. No prose, hidden profiles, prompts, model replies or images.
function comparisonData(list,pairs) {
  const sessions = list.map(({ run,spec,result,rating,lesson,audit,device,panel }) => {
    const { decisions,missedVisuals,unnecessaryVisuals,leakage } = rating;
    const delivered = lesson.imported && deliveredCourse(lesson.opening.input);
    const counts = {
      turns:result.turns, tutor:result.tutor, learner:result.learner,
      screens:audit.screens, learnerScreens:audit.learnerScreens, resourceUpdates:Number(audit.resource),
      delegations:result.delegations, visualDecisions:decisions.length,
      proactive:decisions.filter(d=>d.trigger==="proactive").length,
      attempts:result.plans, repairs:audit.proposals.filter(p=>p.repair.length).length,
      confirmed:result.confirmed, failures:result.failures, feedbackToTutor:audit.delivered,
      retirementNotices:displayRetirements(lesson.turns).length, colorLossBeforeReply:audit.colorLoss.length,
      possibleInkLoss:audit.inkLoss.length,
      attachments:result.attachments,
      helpful:decisions.filter(d=>d.effect==="helpful").length, missed:missedVisuals.length,
      unnecessary:unnecessaryVisuals.length, leakage:leakage.length,
      localHandshakes:result.network.livePosts, localPlannerCalls:result.plans,
      ...(lesson.imported && {localImportCalls:lesson.imported.responsePosts,pinnedReadings:lesson.imported.pinned,
        deliveredReadings:delivered.readings.length,courseImages:Number(!!delivered.image)}),
      blocked:result.network.blocked,
    };
    return { run,scenario:spec.id,device,build:spec.build,learnerBudget:result.learnerBudget,stop:result.stop,
      ...(spec.course.import && {importArm:spec.course.import.arm}),
      ...(panel && {lab:{
        strategy:spec.lab.strategy,seed:spec.lab.seed,transfer:panel.final.transfer.outcome,exposed:panel.transfer.exposed,
        disagreements:panel.disagreements,adjudicated:Boolean(panel.adjudication),
        observers:panel.judgments.map(j=>({scores:j.scores,transfer:j.transfer.outcome})),
        citations:Object.fromEntries(Object.entries(panel.final.axes).map(([key,v])=>[key,v?.turns ?? null])),
        transferTurns:panel.final.transfer.turns,
        alteredTranscripts:lesson.turns.filter(altered).map(t=>t.index),
        tutorViews:audit.tutorViews ?? [],
        paperChanges:paperChanges(lesson.turns),
        paper:lesson.turns.filter(t=>t.paper).map(t=>({turn:t.index,...t.paper})),
        notebook:lesson.turns.filter(t=>t.ink).map(({index,action,ink})=>({
          turn:index,action,before:ink.before,after:ink.after,sharing:ink.sharing,
        })),
      }}),
      matchingCases:list.filter(r => r.run!==run && caseKey(r)===caseKey({spec,lesson})).map(r=>r.run),
      tutorMoves:rating.reasoning.map(({turn,kind})=>({turn,kind})),
      counts,scores:rating.scores,missedVisuals,unnecessaryVisuals,leakage,colorLoss:audit.colorLoss,inkLoss:audit.inkLoss,
      visuals:decisions.map(({turn,trigger,effect}) => {
        const t = lesson.turns.find(e=>e.index===turn);
        return { turn,trigger,effect,delivery:t.delivery,http:t.http,attempts:t.attempts,rejections:t.rejections };
      }) };
  });
  const totals = {};
  for (const {counts} of sessions) for (const [k,v] of Object.entries(counts)) totals[k]=(totals[k] ?? 0)+v;
  return { kind:"independent-single-sessions",audio:"unavailable",totals,sessions,agreement:agreement(list),...(sessions.some(s=>s.lab) && {pairs}) };
}

export async function report(runs, destination) {
  assert.ok(runs.length && new Set(runs).size === runs.length);
  const list = [];
  for (const run of runs) list.push(await inspect(run));
  const count = list.length;
  const pairs = strategyPairs(list);
  const votes = agreement(list);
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
    (votes ? '<p>Before adjudication, observers agreed on '+votes.axisMatches+' of '+votes.axes+
      ' teaching ratings and '+votes.transferMatches+' of '+votes.sessions+' transfer judgments. Both left '+
      votes.bothUnscored+' dimensions unscored. '+votes.adjudicated+' sessions needed adjudication. Agreement cannot establish accuracy.</p>' : '')+
    reviewLinks(list)+pairGuide(list,pairs)+comparison(list);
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
  write(data,comparisonData(list,pairs));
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
