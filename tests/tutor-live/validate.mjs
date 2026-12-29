// Fail before simulator startup if a proposed session would not be an
// eligible teaching task. Use the same readers in a separate disposable DB.
import assert from "node:assert/strict";
import { z } from "zod";
import { standaloneQuestion, practiceAnswerHidden } from "../../packages/backend/dist/tutor-material.js";
import { makeImportedFixture } from "./imported.mjs";
import { makeFixture } from "./fixture.mjs";
import { scenario, scenarioName } from "./scenario.mjs";
import { assertOffline, networkAudit } from "./offline.mjs";

export async function validateCourses(app,db,input) {
  const cases = z.array(z.strictObject({ id:scenarioName,course:scenario })).min(1).max(64).parse(input);
  let failed = 0, imports = 0, posts = 0;
  for (const [i,{ id,course }] of cases.entries()) {
    const { lesson,resource,profile,criteria } = course;
    try {
      if (!course.import) assert.ok(standaloneQuestion(resource.application.prompt),
        "Use one self-contained question in resource.application.prompt. Separate compound questions.");
      if (resource.transfer) assert.ok(standaloneQuestion(resource.transfer.prompt),
        "Use a self-contained question for transfer");
      for (const key of [resource.openingAnswer,resource.application?.answer,resource.transfer?.answer].filter(Boolean)) {
        assert.ok(practiceAnswerHidden(key,...Object.values(profile)),"Keep reference answers out of the learner profile");
      }
      const publicFields = [lesson,resource.explanation,resource.contrast,resource.connection,resource.application?.prompt,profile];
      assert.ok(!criteria.some(line => JSON.stringify(publicFields).includes(JSON.stringify(line).slice(1,-1))),
        "Keep teaching criteria out of the public material and profile");
      const remoteAddress = "127.0.0." + (i + 1);
      const email = "case-" + i + "@example.test";
      if (course.import) {
        const {imported} = await makeImportedFixture(app,db,course,{email,remoteAddress,validate:true});
        imports++;
        posts += imported.responsePosts;
        console.log("Validated",id,"through import, approval and Live admission",imported);
        continue;
      }
      const fixture = await makeFixture(app,db,lesson,{resource,email,remoteAddress});
      const origin = process.env.AUTH_BASE_URL;
      const login = await app.inject({ method:"POST",url:"/api/auth/sign-in/email",remoteAddress,headers:{ origin },
        payload:{ email:fixture.email,password:fixture.password } });
      assert.equal(login.statusCode,200,"Disposable login failed");
      const headers = { origin,authorization:"Bearer " + login.headers["set-auth-token"] };
      const session = await app.inject({ method:"GET",url:"/api/v1/tutor/sessions/" + fixture.sessionId,headers,remoteAddress });
      assert.equal(session.statusCode,200,"Session read failed");
      assert.equal(session.json().board.instructions,lesson.prompt,"Opening task changed during preparation");
      console.log("Validated",id,"through the local course, resource and session readers");
    } catch (error) {
      console.error("Invalid scenario",id,"·",error.message.split("\n",1)[0]);
      failed++;
    }
  }
  assertOffline();
  const audit = networkAudit();
  assert.equal(audit.livePosts,imports);
  assert.equal(audit.responsePosts,posts);
  assert.equal(audit.loopbackListens,0);
  assert.equal(failed,0,"Correct the invalid scenarios before starting a simulator");
}
