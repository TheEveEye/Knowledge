// Substitute only the two exact conversions used by document-vision.
// Rendering happens in this process, inside the existing offline guard.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { dirname, join, sep } from "node:path";
import { lstat, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { promisify } from "node:util";

export function execFile() { throw Error("No external converters in the import lab"); }
execFile[promisify.custom] = async (command, args, options) => {
  const file = args.at(-1), root = tmpdir();
  assert.ok(root === process.env.DB_HOST && /^\/tmp\/tutor-live\.[a-zA-Z0-9]{6,8}$/.test(root));
  assert.ok(file.startsWith(root) && /^\/knowledge-page-[a-zA-Z0-9]{6}\/page$/.test(file.slice(root.length)));
  const folder = await lstat(dirname(file)), info = await lstat(file);
  assert.ok(folder.isDirectory() && info.isFile() && info.nlink === 1 && info.size <= 25 * 1024 * 1024 &&
    [folder, info].every(node => node.uid === process.getuid() && !(node.mode & 0o077)));
  if (command === "pdftoppm") {
    assert.match(args[1], /^[1-9]\d{0,6}$/);
    assert.deepEqual(args, ["-f", args[1], "-l", args[1], "-singlefile", "-cropbox", "-scale-to", "2560",
      "-jpeg", "-jpegopt", "quality=94", file, file]);
  } else {
    assert.equal(command, "vipsthumbnail");
    assert.deepEqual(args, ["--size=2560x2560>", "-o", file + ".jpg[Q=94,strip]", file]);
  }
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(30_000)]);
  const bytes = await readFile(file, { signal });
  const { createCanvas, loadImage } = await import("@napi-rs/canvas");
  function canvas(width, height) {
    const target = createCanvas(Math.ceil(width), Math.ceil(height));
    const context = target.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, target.width, target.height);
    return { target, context };
  }
  let image;
  if (command === "pdftoppm") {
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, maxImageSize: 45_000_000,
      standardFontDataUrl: join(dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json")), "standard_fonts") + sep });
    try {
      const page = await (await task.promise).getPage(Number(args[1]));
      const { width, height } = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 2560 / Math.max(width, height) });
      const { target, context } = canvas(viewport.width, viewport.height);
      const rendering = page.render({ canvasContext: context, viewport });
      signal.addEventListener("abort", () => rendering.cancel(), { once: true });
      await rendering.promise;
      image = target;
    } finally { await task.destroy(); }
  } else {
    assert.ok(bytes.subarray(0, 3).toString("hex") === "ffd8ff" || bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a",
      "The in-process photo renderer supports only JPEG and PNG");
    const photo = await loadImage(bytes);
    const scale = Math.min(1, 2560 / Math.max(photo.width, photo.height));
    const { target, context } = canvas(photo.width * scale, photo.height * scale);
    context.drawImage(photo, 0, 0, target.width, target.height);
    image = target;
  }
  signal.throwIfAborted();
  await writeFile(file + ".jpg", await image.encode("jpeg", 94), { signal, mode: 0o600, flag: "wx" });
};
