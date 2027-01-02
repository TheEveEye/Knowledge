import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { courseEntry, physicsCourseID, prepareCourse } from "../dist/course.js";
import { describeWork, validateWork } from "../dist/tutor-board.js";
import { newLesson } from "../dist/tutor-lesson.js";
import { topicOpening } from "../dist/tutor-opening.js";
import { coursePlan } from "../dist/tutor-planning.js";

const { goals } = prepareCourse(randomUUID(), [], physicsCourseID);
const settings = { mode: "topic", scope: "further", practice: "adaptive", sourceIDs: [], voiceVersion: "0.6.2",
  selection: { funding: "api", connectionID: null }, question: "", workspaceControls: true, activityControls: true };

test("each thermodynamics opening has an interactive comparison and two return cases covering the other criteria", () => {
  for (const goal of goals) {
    const { spec } = courseEntry(goal);
    const visit = (previous, returnCase) => topicOpening({ ...settings, previousEvidence: [], restricted: false,
      courseVisit: { voiceVersion: settings.voiceVersion, reviewed: !!previous, returnCase } }, goal, previous);
    const first = visit();
    const { current: { board, work } } = newLesson(settings, goal, first);
    assert.equal(board.kind, "diagram");
    assert.ok(!JSON.stringify(board).includes(spec.reference.boardInterpretation));
    const { operations } = spec.visual.plan;
    const { options } = operations.find(op => op.action === "interact").controls[0];
    assert.ok(options.length >= 2);
    for (const index of options.keys()) {
      const candidate = { ...work, canvas: [index] };
      validateWork(board, candidate);
      const visible = describeWork(board, candidate).canvas.visibleLayers;
      const expected = operations.filter(op => op.object?.group === "layer" + index).map(op => op.object.id);
      assert.ok(expected.length);
      assert.deepEqual(new Set(visible), new Set(expected), goal.courseKey);
    }
    const targets = [...first.targetCriterionIDs];
    const { returnCases } = coursePlan(goal, settings.voiceVersion).prepared;
    assert.equal(returnCases.length, 2);
    for (const [i, item] of returnCases.entries()) {
      const next = visit(board.instructions, i + 1);
      assert.equal(next.board.instructions, item.question);
      assert.deepEqual(next.targetCriterionIDs, [goal.criteria[item.criterion].id]);
      targets.push(...next.targetCriterionIDs);
    }
    assert.deepEqual(targets.sort(), goal.criteria.map(c => c.id).sort());
  }
});

function objects(code) {
  const { spec } = courseEntry(goals.find(g => g.courseKey === code));
  return Object.fromEntries(spec.visual.plan.operations.filter(op => op.object).map(op => [op.object.id, op.object]));
}

// Recover the readings from the drawn tick marks, so a change of scale also changes the tested values.
function axis(items, name) {
  const coordinate = name === "x" ? 0 : 1;
  const tick = i => items[name + "Tick" + i].xy[coordinate];
  const value = i => Number(items[name + "Label" + i].label);
  return position => value(0) + (position - tick(0)) * (value(1) - value(0)) / (tick(1) - tick(0));
}

test("9.1 preserves speed on reflection and represents two equally normalized argon samples", () => {
  const bounce = objects("9.1.A");
  const vector = ({ xy: [x, y, a, b] }) => [a - x, b - y];
  const impulses = [0, 1].map(i => {
    const [vx, vy] = vector(bounce["layer" + i + "in"]);
    assert.equal(Math.hypot(vx, vy), 180);
    assert.deepEqual(vector(bounce["layer" + i + "out"]), [-vx, vy]);
    return 2 * vx;
  });
  assert.equal(impulses[1] / impulses[0], 0.8);
  const items = objects("9.1.B"), speed = axis(items, "x");
  const peaks = [items.sampleA, items.layer1sampleB].map(({ xy }) => {
    const points = [];
    for (let i = 0; i < xy.length; i += 2) points.push([speed(xy[i]), items.xAxis.xy[1] - xy[i + 1]]);
    const area = points.slice(1).reduce((sum, [x, y], i) => sum + (x - points[i][0]) * (y + points[i][1]) / 2, 0);
    // The full height of 240 units represents 0.0028 per m/s. A short right tail is off the graph.
    assert.ok(Math.abs(area * 0.0028 / 240 - 1) < 0.002);
    return points.reduce((top, p) => p[1] > top[1] ? p : top)[0];
  });
  assert.ok(Math.abs(peaks[1] / peaks[0] - Math.sqrt(600 / 300)) < 0.02);
});

test("9.2 extrapolates the fixed-volume readings to absolute zero", () => {
  const items = objects("9.2.A"), celsius = axis(items, "x"), pressure = axis(items, "y");
  for (const t of [0, 50, 100, 150]) {
    const [x, y] = items["point" + t].xy;
    assert.ok(Math.abs(celsius(x) - t) < 0.02);
    assert.ok(Math.abs(pressure(y) - (t + 273.15)) < 0.02);
  }
  const [x, y] = items.layer1extension.xy;
  assert.ok(Math.abs(celsius(x) + 273.15) < 0.02);
  assert.equal(pressure(y), 0);
});

test("9.3 conserves energy for the equal heat capacities as the temperature difference falls to zero", () => {
  const items = objects("9.3.A");
  for (const [i, gap] of [60, 20, 0].entries()) {
    const [a, b] = [0, 1].map(n => parseFloat(items["layer" + i + "temp" + n].label));
    assert.equal(a + b, 120);
    assert.equal(a - b, gap);
  }
});

test("9.4 preserves nT in the two versions of B and distinguishes work on the gas along two paths", () => {
  const tanks = objects("9.4.A");
  for (const i of [0, 1]) {
    const [moles, temperature] = tanks["layer" + i + "label"].label.match(/\d+/g).map(Number);
    assert.equal(moles * temperature, 600);
    assert.equal(Object.keys(tanks).filter(id => id.startsWith("layer" + i + "b")).length, moles * 6);
  }
  const items = objects("9.4.B"), volume = axis(items, "x"), pressure = axis(items, "y");
  for (const [i, work] of [-600, -200].entries()) {
    const [x1, y1, x2, y2] = items["layer" + i + "expansion"].xy;
    const [a, b, c, d] = items["layer" + i + "verticalLeg"].xy;
    assert.equal(a, c);
    assert.equal(y1, y2);
    assert.deepEqual([volume(x1), pressure(b), volume(x2), pressure(d)], [1, 100, 3, 300]);
    assert.deepEqual(i === 0 ? [a, d] : [c, b], i === 0 ? [x1, y1] : [x2, y2]);
    assert.equal(-pressure(y1) * (volume(x2) - volume(x1)), work);
  }
});

test("9.5 heating slopes give the quoted specific heats and bar dimensions give the expected conduction ratios", () => {
  const items = objects("9.5.A"), energy = axis(items, "x"), temperature = axis(items, "y");
  for (const [line, specificHeat] of [[items.pathA, 400], [items.layer1pathB, 800]]) {
    const [x1, y1, x2, y2] = line.xy;
    const mass = parseFloat(items.mass.label);
    assert.equal((energy(x2) - energy(x1)) / (mass * (temperature(y2) - temperature(y1))), specificHeat);
  }
  const bars = objects("9.5.B");
  const rates = [0, 1, 2].map(i => {
    const read = key => Number(bars["layer" + i + key].label.match(/\d+/)[0]);
    const [x, y, a, b] = bars["layer" + i + "link"].xy;
    assert.equal((a - x) / read("length"), 75);
    assert.equal((b - y) / read("area"), 5.6);
    return read("area") * (read("tHot") - read("tCold")) / read("length");
  });
  assert.deepEqual(rates.map(rate => rate / rates[0]), [1, 0.5, 2]);
});

test("9.6 free expansion preserves particle count and makes both halves available", () => {
  const items = objects("9.6.A");
  const divider = items.layer0partition.xy[0];
  const positions = i => Object.values(items).filter(o => o.group === "layer" + i && o.kind === "point").map(o => o.xy[0]);
  const before = positions(0), after = positions(1);
  assert.equal(before.length, 16);
  assert.equal(after.length, before.length);
  assert.ok(Math.max(...before) < divider && Math.min(...after) < divider && Math.max(...after) > divider);
});
