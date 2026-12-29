import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { WebSocket } from "ws";
import { TextPeer } from "./peer.mjs";
import { dynamicsConfig, planTurn, playTurn } from "./dynamics.mjs";

const turn = { role:"student", index:2, words:"Please please explain a little more." };
const config = extra => dynamicsConfig({ speed:0, packetWords:1, pauseRate:0,
  gapMs:100, wpm:200, jitterMs:0, latencyMs:0, overlapRate:0, ...extra });

test("opt-in, bounded timing only, including per-role overrides", () => {
  assert.equal(dynamicsConfig("off"),undefined);
  assert.equal(dynamicsConfig("natural").speed,1);
  for (const raw of ["bad",null,[],{ speed:-1 },{ packetWords:0 },{ seed:-1 },
    { tutor:{ wpm:0 } },{ words:"solution" },{ student:{ dropRate:1.1 } }]) {
    assert.throws(() => dynamicsConfig(raw));
  }
  const c = config({ student:{ wpm:100 } });
  assert.deepEqual(dynamicsConfig(JSON.stringify(c)),c);
  assert.equal(planTurn(0,turn,c).endMs,3700);
  assert.equal(planTurn(0,{ ...turn,role:"tutor" },c).endMs,1900);
});

test("seeded packet schedules are repeatable across lanes; natural preserves speech", () => {
  const c = dynamicsConfig("disrupted");
  const a = planTurn(500,turn,c);
  assert.notDeepEqual(a,planTurn(500,turn,{ ...c,seed:42 }));
  assert.deepEqual(a,planTurn(500,turn,c));
  const words = " ¿Qué tal?  多分…\n🙂 bitte!";
  assert.equal(planTurn(0,{ ...turn,words },dynamicsConfig("natural")).heard,words);
});

test("overlap, pause, hesitation, false start and caption noise have separate evidence", () => {
  const plan = planTurn(100,turn,config({ pauseRate:1, pauseMs:500, overlapRate:1,
    hesitateRate:1, correctionRate:1, degradeRate:1, overlapMs:200 }));
  assert.equal(plan.startMs,800);
  assert.equal(plan.endMs,800 + 6*900 + 5*500);
  assert.equal(plan.events.filter(e => e.type === "pause").length,5);
  assert.ok(plan.events.some(e => e.type === "overlap"));
  assert.match(plan.heard,/um… .*— \[inaudible\]/u);
  assert.doesNotMatch(plan.heard,/please|explain/iu);
  assert.ok(plan.packets.every(p => p.end_ms > p.start_ms));
  assert.match(planTurn(0,turn,config({ correctionRate:1 })).heard,/ex— explain/u);
});

test("loss and repeated packets leave auditable first and last delivered times", () => {
  let partial = 0;
  for (let seed=0; seed<100; seed++) {
    const plan = planTurn(200,turn,config({ seed,dropRate:0.5,repeatRate:0.5,
      delayRate:0.5,jitterMs:2000,outageRate:0.5 }));
    const accepted = plan.packets.filter(p => !p.dropped && !p.retransmission);
    if (accepted.length > 0 && accepted.length < 6) partial++;
    assert.equal(plan.startMs,accepted[0]?.start_ms);
    assert.equal(plan.endMs,accepted.at(-1)?.end_ms);
    assert.equal(plan.heard,accepted.map(p => p.delta).join(""));
    assert.ok(accepted.every((p,i) => !i || p.start_ms >= accepted[i-1].end_ms));
  }
  assert.ok(partial > 80);
});

test("retransmit genuine repeated words with identical offsets and no extra heard words", async () => {
  const calls = [];
  const live = { sent:0, say(...args) { calls.push(args); } };
  const result = await playTurn(live,turn,config({ repeatRate:1, repeatMs:850, delayRate:1, delayMs:200 }));
  assert.equal(result.heard,turn.words);
  assert.equal(result.packets[0].atMs,600);
  assert.equal(calls.length,12);
  assert.deepEqual(calls[0],calls[3]);
  assert.notDeepEqual(calls[0],calls[1]);
  assert.equal(live.sent,190);
  const loss = await playTurn(live,turn,config({ dropRate:1, repeatRate:1 }));
  assert.equal(loss.heard,"");
  assert.equal(loss.endMs,undefined);
  assert.equal(calls.length,12);
  assert.equal(live.sent,380);
});

test("wall clock pacing includes waits and respects speed", async () => {
  const live = { sent:0 };
  const result = await playTurn(live,{ role:"tutor",index:3 },config({ speed:2,waitMs:80 }));
  assert.ok(result.elapsedMs >= 38);
  assert.equal(live.sent,8);
});

test("a local socket stalls and resumes with one session and no lost acknowledgment", async t => {
  const server = createServer();
  const live = new TextPeer(server);
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  live.admitted = true;
  const client = new WebSocket("ws://127.0.0.1:" + server.address().port + "/rehearsal",
    { headers:{ Authorization:"Bearer " + live.key } });
  t.after(() => { client.terminate(); live.close(); server.close(); });
  await once(client,"message");
  const packets = [];
  client.on("message", data => packets.push(JSON.parse(data)));
  const pause = live.pauseTransport.bind(live);
  live.pauseTransport = () => {
    pause();
    client.send(JSON.stringify({ type:"session.instructions.append",event_id:"example" }));
    live.emit({ type:"buffered" });
  };
  const resume = live.resumeTransport.bind(live);
  live.resumeTransport = () => {
    assert.equal(live.events.length,0);
    assert.equal(packets.length,0);
    resume();
  };
  const result = await playTurn(live,turn,config({ speed:20, outageRate:1,outageMs:2000 }));
  assert.deepEqual(result.events.map(e => e.type),["disconnect","resume"]);
  assert.ok(result.packets.every(p => p.atMs >= result.events[1].atMs));
  await new Promise((resolve,reject) => {
    const timer = setTimeout(() => reject(Error("missing acknowledgment")),2000);
    client.on("message", () => {
      if (packets.length === 8) { clearTimeout(timer); resolve(); }
    });
  });
  assert.equal(packets[0].type,"buffered");
  assert.equal(packets.filter(p=>p.client_event_id === "example").length,1);
  assert.equal(packets.map(p=>p.delta).join(""),turn.words);
  assert.equal(live.events.length,1);
});
