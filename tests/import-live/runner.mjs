import { assertOffline } from "../tutor-live/offline.mjs";
import { randomBytes } from "node:crypto";
import { read } from "./exchange.mjs";
import { importCourse } from "./course.mjs";
import { readback } from "./saved.mjs";
import { loadConfig } from "../../apps/api/dist/config.js";
import { createApp } from "../../apps/api/dist/app.js";
import { createDatabase } from "../../apps/api/dist/db/client.js";

const [file, output, probes] = process.argv.slice(2);
Object.assign(process.env, {
  EMAIL_AUTH_ENABLED: "true", EMAIL_API_KEY: "re_local_only",
  AUTH_SECRET: randomBytes(32).toString("hex"), AI_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
  CHATGPT_SELF_HOSTED_ENABLED: "true",
});
const config = loadConfig();
const { db, pool } = createDatabase(config);
const app = createApp(config);
try {
  const manifest = read(file, 64 * 1024);
  const afterSave = readback(probes, manifest.files, output);
  const { digest, responsePosts } = await importCourse({ app, db, manifest, output, afterSave });
  console.log("Imported", output, digest, responsePosts, "offline requests");
} finally {
  await app.close();
  await pool.end();
  assertOffline();
}
