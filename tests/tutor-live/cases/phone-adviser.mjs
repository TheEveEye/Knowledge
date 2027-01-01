import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { AIService, entities, LibraryService, TutorService, tutorCatalogSchema, tutorStartSchema } from "@knowledge/backend";
import { makeFixture, motion } from "../fixture.mjs";
import { paperPixels } from "../media.mjs";

// Hold the simulated ChatGPT response open until a *later* spoken turn
// has gone through the production journal on this same voice connection.
const topic = {
  title:"AP Psychology 3.3", prompt:"Does taking a turn tell us who was interested?",
  request:"It depends on who was invited.",
  fallback:"What would you compare?",
  answer:"The proportion of invited students who took a turn.",
};
const note = "Explain how more invitations can build confidence through practice.";
const resume = Promise.withResolvers();
let request;
export default {
  phone:true, topic, plans:[], statuses:[],
  async fixture(app, db, pool) {
    const account = await makeFixture(app,db,motion);
    const {userId} = account;
    const {rows:[{id:connectionID}]} = await pool.query("select id from knowledge.ai_connections where user_id=$1",[userId]);
    const {subject} = await new LibraryService(db).create(userId,randomUUID(),randomUUID(),"ap-psychology");
    const entries = await db.select().from(entities).where(eq(entities.subjectId,subject.id));
    const topicID = entries.find(e=>e.kind==="topic" && e.record.fields.name.startsWith("3.3 ")).id;
    const tutor = new TutorService(db,new AIService(db,pool));
    const scope = {topicID,conceptID:null,sourceIDs:[],objectiveID:null};
    const catalog = await tutor.catalog(userId,subject.id,tutorCatalogSchema.parse({...scope,query:""}));
    const {sessionID} = await tutor.start(userId,subject.id,tutorStartSchema.parse({
      ...scope, objectiveID:catalog.objectives.find(o=>o.courseKey==="3.3.A").id,
      selection:{funding:"chatgpt",connectionID,model:"gpt-6.1-terra",reasoning:"medium"},
      operationID:randomUUID(), mode:"topic", question:"", gapCriterionID:null, diagnostics:true,
      voiceVersion:"0.6.0", scope:"further", feedback:"direct", practice:"adaptive", guidedTopic:true,
      workspaceControls:true, activityControls:true, curveControls:true,
    }),AbortSignal.timeout(10000));
    return {...account,subjectId:subject.id,sessionId:sessionID};
  },
  async adviser(body, signal) {
    if (request) return "PASS";
    request = body;
    await Promise.race([resume.promise, new Promise((_,reject) =>
      signal.addEventListener("abort",()=>reject(signal.reason),{once:true}))]);
    return note;
  },
  async afterRequest({live,directory,until,state,play,line}) {
    // Give the real device clock time to pass the quiet guard. Even a
    // long pause is insufficient until a substantive reply arrives.
    await delay(1650);
    assert.equal(request,undefined);
    const words = "Invitations tell us who had the opportunity.";
    await play(live,directory,await line("tutor",words));
    await until("adviser request after turn change",()=>request,7000);
    assert.equal(request.model,"gpt-6.3-astra");
    assert.equal(request.reasoning.effort,"low");
    assert.equal(request.store,false);
    const content = request.input[0].content;
    assert.ok(content.includes("Gender socialization") && content.includes('"retrieve"') && content.includes(topic.request));
    assert.ok(!content.includes("possibleTransfer"));
    assert.ok(content.includes("tutor: " + topic.prompt));
    assert.ok(!content.includes(words));
    await until("speech saved before private note",async ()=>(await state()).state.history.at(-1)?.text===words);
    resume.resolve();
    const sent = await until("private advice delivered",()=>live.events.find(e=>e.content?.includes(note)));
    assert.equal(sent.type,"session.thinking.append");
    assert.ok(!(await state()).state.history.some(m=>m.text.includes(note)));
  },
  async checkPaper(path) {
    const {width,height} = await paperPixels(path);
    assert.ok(width>0 && height>0);
    return {width,height};
  },
};
