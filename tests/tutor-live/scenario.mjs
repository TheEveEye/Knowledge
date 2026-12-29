import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { courses } from "./courses.mjs";

// Config is data only. No shell commands, model credentials, network
// destinations, prewritten dialogue, forced tools or completion criteria.
const text = z.string().trim().min(1).max(1200);
const exercise = z.strictObject({ prompt:text, answer:text });
export const scenarioName = z.string().regex(/^[a-z][a-z0-9-]{0,40}$/u);
const learner = {
  profile: z.strictObject({ goal:text, knowledge:text, behaviour:text }),
  criteria:z.array(text).min(1).max(12),
};
const reading = z.strictObject({
  source:z.int().min(1).max(32).default(1),title:text.optional(),position:z.int().positive().optional(),
}).refine(value=>!!value.title !== !!value.position,"Select a reading by title or position");
const imported = z.strictObject({
  ...learner,
  lesson:z.strictObject({ title:text.max(100) }),
  import:z.strictObject({
    arm:scenarioName, manifest:z.string().regex(/^[a-zA-Z0-9_-]{1,100}\.json$/u), concept:text.optional(),
    reading:reading.optional(),
  }).refine(value=>!value.concept || !value.reading,"Select a concept or a reading"),
  resource:z.strictObject({ transfer:exercise }),
});
const authored = z.strictObject({
  lesson: z.strictObject({ title:text.max(100), quote:text, meaning:text, prompt:text }),
  resource: z.strictObject({
    explanation:text, contrast:text, connection:text, openingAnswer:text,
    application:exercise, transfer:exercise.optional(),
  }),
  ...learner,
});
export const scenario = z.union([authored,imported]).refine(({ lesson, resource, profile }) => {
  const { transfer, application, explanation, contrast, connection } = resource;
  if (!transfer) return true;
  const normalize = s => s.normalize("NFKC").toLowerCase().replace(/\s+/gu," ").trim();
  const visible = [...Object.values(lesson), ...Object.values(profile), explanation, contrast, connection, application?.prompt].filter(Boolean);
  return [transfer.prompt, transfer.answer].every(value => {
    const key = normalize(value);
    return visible.every(line => normalize(line) !== key && (key.length < 5 || !normalize(line).includes(key)));
  });
}, "Keep transfer exercises out of lesson and learner inputs");

export function readScenarios(config, includeTransfer = false) {
  const catalog = Object.fromEntries(Object.entries(courses).map(([id,c]) => [
    id, scenario.parse({ lesson:c.lesson, resource:c.resource, profile:c.profile, criteria:c.criteria }),
  ]));
  if (config) {
    const raw = readFileSync(config,"utf8");
    assert.ok(Buffer.byteLength(raw) < 200_000,"Use a small synthetic scenario file");
    const extra = z.record(scenarioName,scenario).parse(JSON.parse(raw));
    for (const [id,course] of Object.entries(extra)) {
      assert.ok(!Object.hasOwn(catalog,id),"Choose a unique scenario name");
      catalog[id] = course;
    }
  }
  // Only strip keys from Zod's parsed copies. A later opt-in can still use the originals.
  if (includeTransfer !== true) {
    for (const course of Object.values(catalog)) delete course.resource.transfer;
  }
  return catalog;
}
