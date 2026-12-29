// One Live connection can cross several tutor_sessions. A guided handoff
// atomically saves finish(nextSessionID) and starts the successor at v1.
// Follow only that explicit chain. Keep a single contiguous journal index
// for audit, including both sides of each finish/start boundary.
import assert from "node:assert/strict";

export async function readVisit(pool,{userId,subjectId,sessionId}) {
  const {rows} = await pool.query(`
    select s.id,s.state,s.version,s.finished,t.payload->>'nextSessionID' as successor
    from knowledge.tutor_sessions s
    left join knowledge.tutor_turns t on t.user_id=s.user_id and t.subject_id=s.subject_id
      and t.session_id=s.id and t.version=s.version and t.action='finish'
    where s.user_id=$1 and s.subject_id=$2 and (s.id=$3::uuid or s.state->>'liveRoot'=$3::uuid::text)`,
    [userId,subjectId,sessionId]);
  const pending = new Map(rows.map(r=>[r.id,r]));
  const steps = [], history = [];
  let id = sessionId, offset = 0;
  while (true) {
    const row = pending.get(id);
    assert.ok(row && (id === sessionId || row.state.liveRoot === sessionId),"Broken Live handoff");
    pending.delete(id);
    steps.push({id,offset,version:row.version});
    for (const m of row.state.history) history.push({...m,version:offset+m.version});
    offset += row.version;
    if (!row.successor) {
      assert.equal(pending.size,0,"Unlinked Live session");
      return {steps,history,version:offset,state:row.state,finished:row.finished};
    }
    assert.ok(row.finished,"Handoff without a finished predecessor");
    id = row.successor;
  }
}

export function speechVersion(visit,role,endMs) {
  return visit.history.findLast(m=>m.role===role && m.live && m.live.endMs===endMs)?.version;
}

export async function visitTurns(pool,{userId,subjectId},steps) {
  const {rows} = await pool.query(`
    select session_id,version,action,payload from knowledge.tutor_turns
    where user_id=$1 and subject_id=$2 and session_id=any($3::uuid[])
    order by array_position($3::uuid[],session_id),version`,[userId,subjectId,steps.map(s=>s.id)]);
  for (const [i,step] of steps.entries()) {
    const turns = rows.slice(step.offset,step.offset+step.version);
    assert.equal(turns.length,step.version);
    assert.ok(turns.every((t,j)=>t.session_id===step.id && t.version===j+1),"Missing or reordered session turn");
    assert.equal(turns[0].action,"start");
    assert.equal(turns.at(-1).action,"finish");
    assert.equal(turns.at(-1).payload.nextSessionID,steps[i+1]?.id,"Changed handoff");
  }
  assert.equal(rows.length,steps.at(-1).offset+steps.at(-1).version);
  return rows.map((row,i)=>({...row,version:i+1}));
}
