import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { issuedIDs } from "./identifiers.mjs";
import { write } from "../tutor-live/exchange.mjs";

export const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const fingerprint = value => digest(JSON.stringify(value));
export function read(path, max = 32 * 1024 * 1024) {
  const stat = lstatSync(path);
  assert.ok(stat.isFile() && stat.size <= max, "Expected bounded local file");
  return JSON.parse(readFileSync(path, "utf8"));
}

function verifyPages(directory, request) {
  const { content } = request.input[0];
  if (!Array.isArray(content)) return;
  for (const [index, part] of content.entries()) {
    if (part.type !== "input_image") continue;
    const file = "page-" + index + ".jpg";
    const path = join(directory, file);
    const stat = lstatSync(path);
    assert.ok(part.image_url.file === file && stat.isFile() && stat.size <= 10 * 1024 * 1024 &&
      digest(readFileSync(path)) === part.image_url.sha256, "Page image changed");
  }
}

export function pending(directory) {
  const packet = read(join(directory, "request.json"));
  assert.ok(Number.isSafeInteger(packet.expires) && packet.expires > Date.now() &&
    !existsSync(join(directory, "closed.json")) && !existsSync(join(directory, "reply.json")),
    "Request already answered or expired");
  verifyPages(directory, packet.request);
  return packet.request;
}

export function reply(directory, answer) {
  pending(directory);
  assert.ok(answer && typeof answer === "object" && !Array.isArray(answer), "Expected one JSON object");
  // No schema repair here. Production validation sees exactly what the role supplied.
  write(join(directory, "reply.json"), answer);
}

// Replace only inline image data with a path and hash. Never persist headers,
// a token, unrelated role inputs or any ambient session state.
const workerFormats = new Set([
  "document_reading", "study_guide", "extraction", "reconciliation", "commit_reconciliation", "direction_review",
  "topic_outline", "topic_assignments", "naming_suggestions", "source_review", "subject_updates",
  "objectives_plan", "objectives_verify",
].map(kind => "knowledge_" + kind));
const teachingFormats = new Set(["knowledge_tutor_exchange", "knowledge_tutor_turn", "knowledge_tutor_source_check"]);

function unpack(directory, body, manual) {
  const request = JSON.parse(body);
  assert.ok(request.store === false && request.stream === true && request.text?.format?.strict === true &&
    request.text.format.type === "json_schema" && (workerFormats.has(request.text.format.name) ||
      manual && teachingFormats.has(request.text.format.name)) &&
    typeof request.instructions === "string" && !request.tools && request.input.length === 1 &&
    request.input[0].role === "user", "Expected one structured worker request");
  const { content } = request.input[0];
  if (typeof content !== "string") {
    assert.ok(Array.isArray(content));
    for (const [index, part] of content.entries()) {
      if (part.type === "input_text" && typeof part.text === "string") continue;
      assert.ok(part.type === "input_image" && part.image_url.startsWith("data:image/jpeg;base64,"));
      const image = Buffer.from(part.image_url.slice("data:image/jpeg;base64,".length), "base64");
      assert.ok(image.length <= 10 * 1024 * 1024 && image.subarray(0, 3).toString("hex") === "ffd8ff");
      const file = "page-" + index + ".jpg";
      writeFileSync(join(directory, file), image, { flag: "wx", mode: 0o600 });
      part.image_url = { file, sha256: digest(image) };
    }
  }
  return request;
}

// A fresh upload gets a new source ID. Translate only these two exact
// reference fields, never UUID-shaped text inside the educational material.
// Everything else, including schema, prompt and image hash, must match.
function references(json, ids) {
  return JSON.parse(json, (key, value) =>
    (key === "sourceID" || key === "importSourceID") && ids.has(value) ? ids.get(value) : value);
}

const pageRead = "knowledge_document_reading";

// Only the validator feedback may differ from an already served image request.
function originalPageHash(request) {
  const { content } = request.input[0];
  if (!Array.isArray(content) || content.length !== 2 ||
      content[0].type !== "input_text" || content[1].type !== "input_image") return;
  const input = JSON.parse(content[0].text);
  if (!Array.isArray(input?.validationIssues) || !input.validationIssues.length ||
      !input.validationIssues.every(issue => typeof issue === "string" && issue.trim()) ||
      JSON.stringify(input) !== content[0].text) return;
  const original = structuredClone(request);
  original.input[0].content[0].text = JSON.stringify({ ...input, validationIssues: [] });
  return fingerprint(original);
}

function replayTurns(root, source, pin, pagesOnly = false) {
  const { digest: expected, recording, imports } = read(join(root, "result.json"));
  assert.ok(expected === pin && fingerprint(recording) === pin, "Import recording digest mismatch");
  assert.ok(fingerprint(recording.source) === fingerprint(source), "Import source or settings changed");
  const extraction = recording.turns.filter(turn => turn.name === "knowledge_extraction");
  if (extraction.length > 1) {
    assert.ok(extraction.every(turn => Number.isSafeInteger(turn.offset) && turn.offset >= 0),
      "Missing extraction order in recording. Record a fresh import before replay.");
  }
  const unused = recording.turns.map(({ requestHash, replyHash, offset }, index) => {
    const dir = join(root, String(index + 1));
    const { request } = read(join(dir, "request.json"));
    const answer = read(join(dir, "reply.json"));
    assert.ok(fingerprint(request) === requestHash && fingerprint(answer) === replyHash, "Recording changed");
    verifyPages(dir, request);
    return { requestHash, answer, offset, name: request.text.format.name };
  }).filter(turn => !pagesOnly || turn.name === pageRead);
  if (pagesOnly) assert.ok(unused.length, "No document readings in this recording");
  const original = new Map(), current = new Map();
  return {
    identifiers: recording.identifiers,
    hasExact(hash) { return unused.some(turn => turn.requestHash === hash); },
    bind(index, sourceID) {
      const old = imports[index].sourceID;
      assert.ok(old && sourceID && !original.has(sourceID) && !current.has(old));
      original.set(sourceID, old);
      current.set(old, sourceID);
    },
    async respond(actual, signal) {
      const copy = structuredClone(actual);
      const user = copy.input[0];
      if (typeof user.content === "string") user.content = JSON.stringify(references(user.content, original));
      const key = fingerprint(copy);
      const index = unused.findIndex(turn => turn.requestHash === key);
      assert.ok(index >= 0, "No matching recorded request for " + actual.text.format.name);
      const [{ answer, offset }] = unused.splice(index, 1);
      // Parallel extraction may complete out of dispatch order. Release
      // responses when preceding batches have allocated their original IDs.
      if (offset !== undefined) {
        const deadline = Date.now() + 5000;
        while (issuedIDs() < offset && Date.now() < deadline) await delay(10, undefined, { signal });
        assert.equal(issuedIDs(), offset, "Import identifier order changed");
      }
      return references(JSON.stringify(answer), current);
    },
    complete() { assert.equal(unused.length, 0, "Unused recorded requests"); },
  };
}

export function exchange(output, source, { replay, pin, pagesFrom, pagesPin, retryRejectedPages }) {
  assert.ok(retryRejectedPages === undefined || (retryRejectedPages === true && pagesFrom && !replay),
    "Page repairs require pinned pages");
  assert.ok(!(replay && pagesFrom) && !!pagesFrom === !!pagesPin, "Choose one pinned source of responses");
  const history = replay && replayTurns(replay, source, pin);
  const pages = pagesFrom && replayTurns(pagesFrom, source, pagesPin, true);
  const servedPages = new Set();
  const turns = [];
  let failure;
  return {
    identifiers: history?.identifiers,
    bind: history?.bind ?? pages?.bind,
    check() { if (failure) throw failure; },
    async handle(url, options) {
      try {
        if (failure) throw failure;
        assert.ok(url === "https://api.openai.com/v1/responses" &&
          options.headers.Authorization === "Bearer fixture" && options.method === "POST" &&
          options.redirect === "error" && typeof options.body === "string", "Unexpected import request");
        const { signal } = options;
        signal.throwIfAborted();
        const id = turns.length + 1, dir = join(output, String(id));
        mkdirSync(dir, { mode: 0o700 });
        const request = unpack(dir, options.body, source.manual === true);
        const turn = { requestHash: fingerprint(request), name: request.text.format.name };
        let prior = history || (turn.name === pageRead && pages);
        if (pages && prior) {
          const original = retryRejectedPages && originalPageHash(request);
          // A recorded retry also consumes the one retry for this page.
          const eligible = original && servedPages.delete(original);
          if (eligible && !pages.hasExact(turn.requestHash)) {
            turn.pageRepairOf = original;
            prior = undefined;
          } else turn.pageRecording = pagesPin;
        }
        turns.push(turn);
        const started = Date.now(), expires = started + 240_000;
        write(join(dir, "request.json"), { request, expires: prior ? 0 : expires });
        try {
          const path = join(dir, "reply.json");
          if (prior) write(path, await prior.respond(request, signal));
          else {
            console.log("Awaiting processor", id, turn.name);
            while (!existsSync(path)) {
              if (Date.now() >= expires) throw Error("Processor timed out");
              await delay(100, undefined, { signal });
            }
          }
          signal.throwIfAborted();
          verifyPages(dir, request);
          const answer = read(path), delta = JSON.stringify(answer);
          turn.replyHash = fingerprint(answer);
          if (retryRejectedPages && turn.pageRecording) servedPages.add(turn.requestHash);
          if (turn.name === "knowledge_extraction") turn.offset = issuedIDs();
          const completed = { type: "response.completed", response: { status: "completed", output: [
            { type: "message", content: [{ type: "output_text", text: delta }] },
          ] } };
          const frames = [{ type: "response.output_text.delta", delta }, completed];
          return new Response(frames.map(event => "data: " + JSON.stringify(event) + "\n\n").join(""),
            { headers: { "content-type": "text/event-stream" } });
        } finally {
          write(join(dir, "closed.json"), { elapsedMs: Date.now() - started });
        }
      } catch (error) {
        failure ??= error;
        throw error;
      }
    },
    finish(identifiers) {
      if (failure) throw failure;
      history?.complete();
      pages?.complete();
      const recording = { source, turns, identifiers };
      return { digest: pin ?? fingerprint(recording), ...(history ? { replayed: recording } : { recording }), responsePosts: turns.length };
    },
  };
}
