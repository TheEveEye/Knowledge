import assert from "node:assert/strict";
import { put } from "../plans.mjs";

function mirror(incidentX) {
  const angle = put("incidence", "angle", [
    "ray.2", "ray.3", "ray.0", "ray.1", "normal.2", "normal.3",
  ], "45°");
  angle.object.at = [255, 115];
  return {
    mode: "create", title: "Light at a mirror", help: "givens",
    description: "An incident ray meets a horizontal mirror. The angle to the dashed normal is marked.",
    operations: [
      put("mirror", "bar", [70, 260, 530, 260], "Mirror", "teal"),
      put("ray", "arrow", [incidentX, 70, 300, "mirror.1"], "", "blue"),
      put("normal", "dashed", ["ray.2", "ray.3", "ray.2", 40], ""),
      angle,
    ],
  };
}

export default {
  topic: {
    title: "Angles of incidence",
    quote: "Angles of incidence and reflection are measured from the normal to a surface.",
    meaning: "Use the normal as the reference for a reflected ray.",
    prompt: "A ray strikes a mirror at 45 degrees from the normal. On which side of the normal should the reflected ray go?",
    request: "Can you draw a diagram of the incoming light on my notebook?",
    followUp: "Should the reflected ray go to the right or left of the dashed line?",
    answer: "It goes to the right, across the normal from the incoming ray.",
  },
  // Both proposals state the given angle. Only the corrected ray draws it.
  plans: [mirror(200), mirror(110)],
  statuses: [200],
  expectedShapes: 4,
  checkAnswer(speech) {
    const { shapes } = speech.illustration.board.sketch.scene;
    assert.deepEqual(shapes.find(s => s.id === "incidence").xy, [300,260,110,70,300,40]);
  },
  checkDisplay(live) {
    assert.ok(live.heard(/ray blue arrow \(110,70\) to \(300,260\)/), "Live should see the corrected ray");
    assert.ok(!live.heard(/ray blue arrow \(200,70\)/), "The rejected ray should stay private");
    // The app splits long descriptions into ordered context packets.
    const display = live.events.flatMap(e => /^(?:Display data |Supporting visual\.)/.test(e.content ?? "")
      ? [e.content.replace(/^Display data \d+\/\d+ · /, "")] : []).join("");
    assert.match(display, /incidence primary angle [^·]*\(300,260\)[^·]*\(110,70\)[^·]*\(300,40\)/,
      "The angle description needs the vertex and both rays");
  },
};
