// The reader test intercepts only document-vision's converter import.
// Keep the private-file lifecycle, image size checks and abort signal.
import assert from "node:assert/strict";
import { readFile, stat, writeFile } from "node:fs/promises";
import { promisify } from "node:util";

export function execFile() { throw Error("Unexpected converter"); }
execFile[promisify.custom] = async (command, args, { signal, timeout, maxBuffer }) => {
  const file = args.at(-1);
  assert.equal((await stat(file)).mode & 0o077, 0);
  assert.equal(timeout, 30_000);
  assert.equal(maxBuffer, 128_000);
  const bytes = await readFile(file, { signal });
  if (command === "pdftoppm") {
    assert.deepEqual(args, ["-f", args[1], "-l", args[1], "-singlefile", "-cropbox", "-scale-to", "2560",
      "-jpeg", "-jpegopt", "quality=94", file, file]);
    await writeFile(file + ".jpg", Buffer.alloc(100, Number(args[1])), { signal });
  } else {
    assert.equal(command, "vipsthumbnail");
    assert.deepEqual(args, ["--size=2560x2560>", "-o", file + ".jpg[Q=94,strip]", file]);
    await writeFile(file + ".jpg", bytes, { signal });
  }
};
