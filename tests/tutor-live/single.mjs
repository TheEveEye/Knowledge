// One synthetic Live session. Only this process can see its disposable DB.
// The quality assessment runs after shutdown, without the model transport.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createExchange, runFolder, write } from "./exchange.mjs";
import { assertOffline, networkAudit } from "./offline.mjs";
import { scenario, scenarioName } from "./scenario.mjs";
import { makeImportedFixture } from "./imported.mjs";
import { makeFixture } from "./fixture.mjs";
import { loadReplay, replayExchange } from "./replay.mjs";
import { labConfig } from "./lab.mjs";
import { createLearnerState } from "./learner-state.mjs";
import { runPanel } from "./panel.mjs";
import { learnerBudget, visitLesson } from "./teach.mjs";

export async function single(args) {
  const { app, db, port, run } = args;
  const root = runFolder(run);
  const spec = JSON.parse(readFileSync(join(root,"scenario.json"),"utf8"));
  const course = scenario.parse(spec.course);
  const lab = spec.lab && labConfig.parse(spec.lab);
  const learner = lab && createLearnerState(course.profile,lab.seed,!!lab.includeEditSpeech);
  const { transfer,...resource } = course.resource;
  if (course.import) assert.ok(lab,"Imported cases require --lab");
  if (lab) assert.ok(transfer,"Missing lab probe");
  const id = scenarioName.parse(spec.id);
  assert.equal(process.env.REHEARSAL_AUDIO,"0");
  assert.equal(process.env.AI_API_DAILY_REQUEST_LIMIT,"1");
  mkdirSync(join(root,"turns"));
  mkdirSync(join(root,"frames"));
  const source = args.replay && loadReplay(args.replay);
  if (source) {
    assert.deepEqual(source.spec,{ id,course,...(lab && { lab }) });
    assert.equal(source.turns,learnerBudget);
  }
  const exchange = source ? replayExchange(source) : createExchange(root);
  let completed = false;
  try {
    await app.listen({ host:"127.0.0.1",port });
    const fixture = course.import ? await makeImportedFixture(app,db,course)
      : await makeFixture(app,db,course.lesson,{ resource });
    if (source) assert.deepEqual(fixture.imported,source.lesson.imported,"Different imported lesson");
    const lesson = await visitLesson({ ...args, fixture, visit:1, root, exchange, course, lab, learner, pad:spec.device.startsWith("iPad") });
    if (fixture.imported) lesson.imported = fixture.imported;
    write(join(root,"lesson.json"),lesson);
    assert.ok(lesson.finished && lesson.shutdown);
    assert.equal(lesson.task,fixture.imported?.task ?? course.lesson.prompt);
    assert.ok(lesson.turns.every(t => !t.interruption), "An action timed out");
    const network = networkAudit();
    assertOffline();
    assert.equal(network.livePosts,1);
    assert.equal(network.responsePosts,lesson.attempts.length + (fixture.imported?.responsePosts ?? 0));
    assert.equal(network.loopbackListens,1);
    const count = predicate => lesson.turns.filter(predicate).length;
    const result = {
      mode:source ? "replay" : "single", source:args.replay, scenario:id, learnerBudget, network, audio:"unavailable",
      finished:lesson.finished, turns:lesson.turns.length, stop:lesson.stopReason,
      tutor:count(t => t.role === "tutor"), learner:count(t => t.role === "learner"),
      delegations:count(t => t.action === "delegate"), plans:lesson.attempts.length,
      confirmed:count(t => t.delivery === "confirmed"), failures:count(t => t.delivery && t.delivery !== "confirmed"),
      attachments:lesson.saved.filter(v => v.drawingAttached).length,
    };
    write(join(root,"result.json"),result);
    if (learner) {
      const trajectory = learner.snapshot();
      write(join(root,"learner-state.json"),trajectory);
      if (!source) {
        const panel = await runPanel({root,course:{ ...course,resource },lesson,exchange,transfer,trajectory});
        write(join(root,"panel.json"),panel);
        const { axes,transfer:outcome,resolutions,...rating } = panel.final;
        write(join(root,"quality.json"),rating);
        assertOffline();
        assert.deepEqual(networkAudit(),network,"Unexpected traffic during assessment");
      }
    }
    if (source) exchange.verify(root,lesson);
    console.log("Finished local session",run,JSON.stringify(result));
    completed = true;
  } finally {
    for (const role of ["learner","tutor-1","planner-1"]) exchange.end(role);
    write(join(root,"stopped.json"),{ completed, network:networkAudit() });
  }
}
