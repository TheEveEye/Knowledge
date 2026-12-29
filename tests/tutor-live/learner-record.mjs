import assert from "node:assert/strict";

// An experimental, run-local longitudinal record. Never use quiz grades,
// profile traits, withheld keys or evaluator testimony to fill a gap.
// Keep the attempt conditions in the observer's own words. Truncating a
// sentence could convert a supported attempt into apparent independence.
export function learnerRecord() {
  let scope;
  const entries = [];
  function check(fixture) {
    const current = ["userId","subjectId","objectiveID","objectiveVersion","criterionID"].map(k => fixture[k]);
    assert.ok(current.every(v => typeof v === "string" && v.length));
    scope ??= current;
    assert.deepEqual(current,scope,"Learner, subject or goal changed");
  }
  function record(fixture,review) {
    check(fixture);
    assert.ok(fixture.sessionId && !entries.some(v => v.session === fixture.sessionId));
    assert.equal(review.status,"complete");
    const observations = review.carry.filter(o => o.goals.length === 1 && o.goals[0] === 1);
    entries.push({ session:fixture.sessionId, evidence:structuredClone(observations),
      excluded:review.observations.length - observations.length + review.withheld });
  }
  function prior(fixture) {
    check(fixture);
    assert.ok(!entries.some(v => v.session === fixture.sessionId));
    const selected = [];
    for (const { evidence } of entries.toReversed()) {
      for (const item of evidence) {
        if (Buffer.byteLength(JSON.stringify([...selected,item])) <= 2400) selected.push(structuredClone(item));
      }
    }
    return selected;
  }
  function snapshot() {
    return { kind:"experimental journal observations", audio:"unavailable", proficiencyUpdated:false,
      visits:entries.map((v,i) => ({ visit:i+1, eligible:v.evidence, excluded:v.excluded })) };
  }
  return { record, prior, snapshot };
}
