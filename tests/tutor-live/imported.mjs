// The only input to the processor is its own pinned, local import manifest.
// The session always starts through the same endpoints as a student selection.
import assert from "node:assert/strict";
import { hash, randomUUID } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, sep } from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { entities, tutorSessions } from "../../packages/backend/dist/schema.js";
import { courseInput, deliveredCourse } from "./course-input.mjs";
import { participantInput } from "./participant.mjs";
import { textOffer } from "./peer.mjs";

export function readManifest(directory, name) {
  assert.ok(directory && isAbsolute(directory), "Use --imports DIR for an imported case");
  const root = realpathSync(directory);
  function inside(path) {
    assert.ok(isAbsolute(path) && realpathSync(path).startsWith(root + sep), "Keep all import files inside --imports");
    return path;
  }
  const file = inside(join(root,name));
  const info = statSync(file);
  assert.ok(info.isFile() && info.size <= 200_000, "Expected a small import manifest");
  const manifest = JSON.parse(readFileSync(file,"utf8"));
  assert.match(manifest.pin,/^[0-9a-f]{64}$/u,"Pin the recorded import digest");
  assert.ok(statSync(inside(manifest.replay)).isDirectory(),"A completed local import replay is required");
  for (const source of manifest.files) inside(source.path);
  return manifest;
}

// Match the eligible rows in Learn with Tutor for the primary source.
export function chooseReading(materials,sourceID,selector) {
  const source = materials.filter(item=>item.lesson === true && item.sourceIDs[0] === sourceID);
  const matches = source.filter((item,index)=>selector.title ? item.title.trim() === selector.title : index+1 === selector.position);
  assert.equal(matches.length,1,"Choose exactly one visible reading eligible for a lesson");
  const [{id,version}] = matches;
  return {id,version};
}

export async function startImportedSession(db, fixture, title, {concept,reading}) {
  const { userId,subjectId,selection,api } = fixture;
  const base = "/subjects/"+subjectId;
  const settings = { topicID:null,conceptID:null,objectiveID:null,sourceIDs:[],selection,operationID:randomUUID(),
    mode:"topic",question:"",gapCriterionID:null,voiceVersion:"0.2.3",practice:"adaptive",
    feedback:"supportive",scope:"required",curveControls:true,activityControls:true,
    workspaceControls:true,diagnostics:true };
  if (reading) {
    const source = fixture.imports[reading.source-1];
    assert.ok(source,"No such uploaded source");
    const {materials} = await api(base+"/snapshot");
    return api(base+"/tutor/sessions",{...settings,reading:chooseReading(materials,source.sourceID,reading)});
  }
  let conceptID = null;
  if (concept) {
    const matches = await db.select({id:entities.id}).from(entities).where(and(
      eq(entities.userId,userId),eq(entities.subjectId,subjectId),eq(entities.kind,"concept"),
      sql`${entities.record}->>'isRetired' = 'false' and ${entities.record}->'fields'->>'name' = ${concept}`));
    assert.equal(matches.length,1,"Select one unambiguous approved concept");
    conceptID = matches[0].id;
  }
  const scope = { topicID:null,conceptID,sourceIDs:[],objectiveID:null };
  const catalog = await api(base+"/tutor/catalog",{ ...scope,query:title });
  const [goal] = catalog.objectives;
  assert.ok(goal,"No eligible objective after approval. Check import preparation.");
  return api(base+"/tutor/sessions",{...settings,conceptID:conceptID ?? goal.conceptID,
    objectiveID:goal.id,guidedTopic:true});
}

// Compare like readings across arms, preserving the file digest for whole sources.
export function originalKey({sha256,readingPages}) {
  if (!readingPages) return sha256;
  const {first,last,total} = readingPages;
  return hash("sha256",JSON.stringify(["readingPages",sha256,first,last,total]));
}

export async function makeImportedFixture(app,db,course,{email,remoteAddress,validate=false}={}) {
  const { assertOffline,networkAudit,setLocalResponder } = await import("./offline.mjs");
  const { importCourse } = await import("../import-live/course.mjs");
  const manifest = readManifest(process.env.REHEARSAL_IMPORTS,course.import.manifest);
  const output = join(process.env.TMPDIR,randomUUID());
  const before = networkAudit();
  const fixture = await importCourse({app,db,manifest,output,email,remoteAddress});
  const { userId,subjectId,password,digest,responsePosts,api } = fixture;
  assert.equal(digest,manifest.pin,"Imported material changed");
  assert.equal(networkAudit().responsePosts-before.responsePosts,responsePosts);
  const originals = fixture.imports.map(originalKey);
  const {sessionID:sessionId} = await startImportedSession(db,fixture,course.lesson.title,course.import);
  const [{state}] = await db.select({state:tutorSessions.state}).from(tutorSessions).where(and(
    eq(tutorSessions.userId,userId),eq(tutorSessions.subjectId,subjectId),eq(tutorSessions.id,sessionId)));
  const task = state.current.prompt.text;
  const path = "/tutor/sessions/"+sessionId;
  const page = await api(path);
  participantInput({task,board:page.board.instructions},course);

  // Check the actual first Live context before opening a simulator. No role
  // answers or transport are needed. This disposable session is never reused.
  if (validate) {
    setLocalResponder(async (url, opts) => {
      assert.equal(url,"https://api.openai.com/v1/live/sessions");
      const {session,transport} = JSON.parse(opts.body);
      assert.equal(transport.sdp,textOffer);
      const input = courseInput(output,session.input,true);
      participantInput({instructions:session.instructions,input},course);
      const {readings,image} = deliveredCourse(session.input);
      console.log("Live opening received",readings.length,"readings and",Number(!!image),"images");
      return Response.json({session:{id:randomUUID()},transport:{type:"webrtc",sdp:textOffer}});
    });
    try {
      await api(path+"/voice?dialogue=live&opening=live&workspace=live&notebook=sketch&plan=focused",
        {expectedVersion:1,sdp:textOffer,dcid:page.liveChannelID});
    } finally { setLocalResponder(()=>{throw Error("Unexpected request after imported course validation");}); }
  }
  assertOffline();
  assert.equal(networkAudit().livePosts-before.livePosts,Number(validate));
  assert.equal(networkAudit().responsePosts-before.responsePosts,responsePosts);
  return {email:fixture.email,password,userId,subjectId,sessionId,
    imported:{originals,digest,responsePosts,task,objective:state.objective.title,pinned:state.sourcePin.items.length}};
}
