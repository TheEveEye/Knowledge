import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { courses } from "./courses.mjs";

// Config is data only. No shell commands, model credentials, network
// destinations, prewritten dialogue, forced tools or completion criteria.
const text = z.string().trim().min(1).max(1200);
export const scenario = z.strictObject({
  lesson: z.strictObject({ title:text.max(100), quote:text, meaning:text, prompt:text }),
  resource: z.strictObject({
    explanation:text, contrast:text, connection:text, openingAnswer:text,
    application:z.strictObject({ prompt:text, answer:text }),
  }),
  profile: z.strictObject({ goal:text, knowledge:text, behaviour:text }),
  criteria:z.array(text).min(1).max(12),
});
export const scenarioName = z.string().regex(/^[a-z][a-z0-9-]{0,40}$/u);

export function readScenarios(config) {
  const builtIn = Object.fromEntries(Object.entries(courses).map(([id,c]) => {
    const { transfer, ...resource } = c.resource;
    return [id, scenario.parse({ lesson:c.lesson, resource, profile:c.profile, criteria:c.criteria })];
  }));
  if (!config) return builtIn;
  const raw = readFileSync(config,"utf8");
  assert.ok(Buffer.byteLength(raw) < 200_000,"Use a small synthetic scenario file");
  const extra = z.record(scenarioName,scenario).parse(JSON.parse(raw));
  for (const id of Object.keys(extra)) assert.ok(!Object.hasOwn(builtIn,id),"Choose a unique scenario name");
  return { ...builtIn, ...extra };
}
