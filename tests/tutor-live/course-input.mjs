// Expose exactly the image already admitted by Live, never a document path.
// The original provider payload remains in lesson.json for byte-level audit.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function courseInput(root,input,save=false) {
  const result = structuredClone(input);
  const prefix = "data:image/jpeg;base64,";
  for (const message of result) for (const part of message.content) {
    if (part.type !== "input_image") continue;
    assert.ok(part.image_url.startsWith(prefix),"Unexpected course image reference");
    const bytes = Buffer.from(part.image_url.slice(prefix.length),"base64");
    assert.ok(bytes.length <= 10*1024*1024 && bytes.subarray(0,3).toString("hex")==="ffd8ff");
    const file = join(root,"course.jpg");
    if (save) writeFileSync(file,bytes,{flag:"wx",mode:0o600});
    else assert.ok(readFileSync(file).equals(bytes),"Changed course image");
    delete part.image_url;
    part.file = file;
  }
  return result;
}

// On technical replay, fresh imports allocate new IDs and proof hashes.
// Ignore those metadata fields only. Preserve the delivered words, order,
// locations, warnings, image bytes, teaching instructions and app updates.
export function replayOpening(opening) {
  const copy = structuredClone(opening);
  for (const message of copy.input) for (const part of message.content) {
    if (part.type === "input_image") part.file = createHash("sha256").update(readFileSync(part.file)).digest("hex");
    if (part.type !== "input_text" || !part.text.startsWith('{"courseSources":')) continue;
    const {courseSources} = JSON.parse(part.text);
    for (const key of ["objectiveID","objectiveVersion","proof"]) delete courseSources[key];
    const ids = new Map();
    function ordinal(value) {
      if (!ids.has(value)) ids.set(value,ids.size);
      return ids.get(value);
    }
    for (const row of courseSources.readings) {
      for (const key of ["id","version"]) delete row[key];
      if (row.criterionIDs) row.criterionIDs = row.criterionIDs.map(ordinal);
      for (const source of row.parts) source.sourceID = ordinal(source.sourceID);
    }
    part.text = JSON.stringify({courseSources});
  }
  return copy;
}


// A pin can be omitted from Live when a reading exceeds its budget.
// Count the delivered records independently from the session's pins.
export function deliveredCourse(input) {
  const parts = input.flatMap(message=>message.content);
  const text = parts.find(p=>p.type === "input_text" && p.text.startsWith('{"courseSources":'));
  const image = parts.find(p=>p.type === "input_image");
  return { readings:text ? JSON.parse(text.text).courseSources.readings : [], image:image?.image_url };
}
