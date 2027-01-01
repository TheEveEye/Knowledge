import assert from "node:assert/strict";
import { paperPixels } from "../media.mjs";
import { put } from "../plans.mjs";

// Keep the stations fixed. Only the active route and its landmark should
// appear on the learner's sheet and in Tutor's view of the drawing.
async function routes(path) {
  const { pixels, width } = await paperPixels(path, 0.72);
  let blue = 0, orange = 0, blueY = 0, orangeY = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i+1], b = pixels[i+2];
    const y = Math.floor(i / (4 * width));
    if (r < 75 && b > 185 && b-g > 45) {
      blue++;
      blueY += y;
    } else if (r > 215 && g > 95 && g < 190 && b < 80) {
      orange++;
      orangeY += y;
    }
  }
  return { blue, orange, blueY: blueY / (blue || 1), orangeY: orangeY / (orange || 1) };
}

export default {
  topic: {
    title: "Routes to the station",
    quote: "A closure can change the route while leaving its endpoints unchanged.",
    meaning: "Identify the landmark on a detour and distinguish it from the usual route.",
    prompt: "The bus goes from school to the station via the hill. When the road closes, it goes via the lake. What changes?",
    request: "Can you draw an interactive diagram of the routes and let me switch between open and closed?",
    followUp: "Which landmark is on the detour while the road is closed?",
    answer: "The bus passes the lake instead of the hill, but it still goes to the station.",
  },
  plans: [{
    mode: "create", title: "Bus routes", help: "givens",
    description: "Switch the road condition to follow the bus from school to the station.",
    operations: [
      put("school", "point", [75,190], ""),
      put("station", "point", [525,190], ""),
      put("from", "text", [75,70], "School"),
      put("to", "text", [525,70], "Station"),
      put("hill", "path", [75,190,195,93,405,93,525,190], "Hill", "blue"),
      put("lake", "path", [75,190,195,287,405,287,525,190], "Lake", "orange"),
      { action: "interact", comparison: null,
        controls: [{ id: "road", label: "Road", options: ["Open", "Closed"], initial: 0 }],
        layers: ["hill","lake"].map((target, equals) =>
          ({ target, trace: false, when: [{ control: "road", equals }] })),
      },
    ],
  }],
  expectedShapes: 4, statuses: [200],
  async checkPaper(path) {
    const start = await routes(path);
    assert.ok(start.blue > 400 && start.orange < 80, "The open road should show just the hill route");
    return start;
  },
  checkDisplay(live) {
    assert.ok(live.heard(/Road: Open/u) && live.heard(/hill blue path/u));
    assert.ok(!live.heard(/lake orange path/u), "The alternate route should stay hidden");
  },
  async checkInk({ changeControl, live, screen, capture, until }) {
    const start = await routes(screen);
    const cursor = live.events.length;
    await changeControl({ id: "road", index: 1 });
    await until("Live receives the changed route", () => live.events.slice(cursor).some(e =>
      /Road: Closed.*Visible layers · lake/u.test(e.content ?? e.instructions ?? "")));
    const path = screen.replace(/\.png$/u, "-closed.png");
    await capture(path);
    const end = await routes(path);
    assert.ok(end.orange > 400 && end.blue < 80, "Closing the road should replace the blue route");
    assert.ok(end.orangeY > start.blueY + 40, "The detour must pass below the original route");
    return end;
  },
  checkAnswer(speech) {
    assert.deepEqual(speech.illustration.work.canvas, [1], "The learner answered using the detour");
  },
};
