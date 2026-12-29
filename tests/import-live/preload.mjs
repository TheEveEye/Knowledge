// The guard is always installed first. Do not grant the worker permission
// to spawn a shell, a converter, or any other process for page rendering.
import { assertOffline } from "../tutor-live/offline.mjs";
import { registerHooks } from "node:module";

assertOffline();
const analysis = new Set(["imports", "import-source-review"].map(name =>
  new URL("../../packages/backend/dist/" + name + ".js", import.meta.url).href));
const identifiers = new URL("./identifiers.mjs", import.meta.url).href;
const vision = new URL("../../packages/backend/dist/document-vision.js", import.meta.url).href;
const renderer = new URL("./renderer.mjs", import.meta.url).href;
registerHooks({
  resolve(name, context, next) {
    if (analysis.has(context.parentURL) && name === "node:crypto") {
      return { shortCircuit: true, url: identifiers };
    }
    if (context.parentURL === vision && name === "node:child_process") {
      return { shortCircuit: true, url: renderer };
    }
    return next(name, context);
  },
});
