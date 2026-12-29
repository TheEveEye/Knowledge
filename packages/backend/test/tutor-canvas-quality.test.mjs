import { test } from "node:test";
import assert from "node:assert/strict";
import { canvasPlan, teachingDrawing } from "../dist/tutor-canvas.js";
import { validateGeneratedBoard } from "../dist/tutor-board.js";
import { diagramValues, diagramLabelKey } from "../dist/tutor-sketch-values.js";

const put = (id, kind, xy, label = "", at = []) => ({
  action: "put", object: { id, kind, xy, label, at, group: "", fill: false, ink: "teal" },
});
const reject = fn => assert.throws(fn, { code: "INVALID_TUTOR_BOARD" });
function draw(operations, exercise, parent, request = "Draw the setup.") {
  const plan = canvasPlan.parse({
    mode: parent ? "edit" : "create", title: "Setup", description: "Follow the labels.", help: "givens", operations,
  });
  const { board, document } = teachingDrawing(plan, exercise, request, { title: "Lesson", criteria: [] }, parent);
  validateGeneratedBoard(board);
  const { scene } = board.sketch;
  for (const [i, a] of scene.labels.entries()) {
    assert.ok(a.x >= 6 && a.y >= 6 && a.x+a.width <= 594 && a.y+a.height <= 394 && a.size >= 16);
    for (const b of scene.labels.slice(i+1)) {
      assert.ok(a.x+a.width+3 <= b.x || b.x+b.width+3 <= a.x || a.y+a.height+3 <= b.y || b.y+b.height+3 <= a.y);
    }
  }
  return { scene, document };
}

test("a value belongs to its case-sensitive unit in text, headings and later edits", () => {
  for (const [unit, spoken, wrong] of [
    ["mA", "milliamps", "A"], ["A", "amperes", "mA"], ["MA", "megaamperes", "mA"],
    ["mK", "millikelvin", "K"], ["K", "kelvins", "mK"], ["kΩ", "kilo-ohms", "Ω"], ["MΩ", "megaohms", "mΩ"],
    ["mmol", "millimoles", "mol"], ["mol", "moles", "mmol"], ["mmol/L", "millimoles per liter", "mol/L"],
    ["μF", "microfarads", "mF"], ["cm", "centimetres", "m"], ["Mm", "megameters", "mm"],
    ["Pa", "pascals", "pA"], ["kHz", "kilohertz", "Hz"], ["mW", "milliwatts", "MW"],
    ["m/s²", "meters per second^2", "m/s"], ["mM", "millimolar", "mm"],
  ]) {
    const given = "3 " + unit;
    const task = "The instrument reads " + given + ". What is the next step?";
    const mark = label => put("value", "text", [300,200], label);
    const first = draw([mark(given)], task);
    assert.deepEqual(diagramValues("three " + spoken), diagramValues(given), spoken);
    assert.equal(first.scene.labels[0].lines.join(" "), given);
    for (const other of ["3 " + wrong, "3", "−3 " + unit, "4 " + unit]) {
      reject(() => draw([mark(other)], task));
      reject(() => draw([mark(other)], task, first.document, "Move the label up."));
    }
  }
  assert.notEqual(diagramLabelKey("3 pA"), diagramLabelKey("3 Pa"));
  assert.deepEqual(diagramValues("3 kΩ"), diagramValues("3 kΩ"));
  assert.deepEqual(diagramValues("3 µF"), diagramValues("3 μF"));
  assert.deepEqual(diagramValues("2 × 10⁻³ A"), diagramValues("2e-3 A"));
  assert.deepEqual(diagramValues("3x + 2y"), new Set(["3", "+2"]));
  assert.deepEqual(diagramValues("3 as a number"), new Set(["3"]));
  for (const label of ["A", "K", "x", "m", "A = ?", "3x", "3"]) {
    draw([put("variable", "text", [300,200], label)], "Mark 3x on the axis. Find A.");
  }
});

test("a subdivision can have equal columns without asserting a solution", () => {
  const box = put("outline", "box", [150,60,450,360]);
  const grid = [box, put("a", "line", [250,60,250,360]), put("b", "line", [350,60,350,360])];
  function page(description, task = "The icon was reduced. What fraction does it cover?") {
    const plan = canvasPlan.parse({ mode: "create", title: "Icon", description, help: "givens", operations: grid });
    const result = teachingDrawing(plan, task, "Divide the icon into three columns.", { title: "Scale", criteria: [] });
    validateGeneratedBoard(result.board);
  }
  for (const description of ["Grid with three equal columns.", "Dividers show equal thirds.",
    "Each is divided into equal centimetre squares."]) page(description);
  for (const description of ["A and B are equal.", "Width equals height.", "The ratio is equal to three.",
    "Three equal columns prove the answer.", "Area is one ninth.", "Three equal columns, A = B."]) {
    reject(() => page(description));
  }
  reject(() => page("Three equal columns.", "Compare the columns. Are they equal?"));
});

test("a downward arrow can carry a short caption", () => {
  const { scene } = draw([put("w", "arrow", [300,100,300,300], "Weight")], "Show the forces on the object.");
  assert.equal(scene.labels[0].lines[0], "Weight");
  assert.ok(scene.labels[0].x > 300 || scene.labels[0].x + scene.labels[0].width < 300);
});

test("water cycle captions sit beside vertical arrows and above or below horizontal ones", () => {
  const { scene } = draw([
    put("rise", "arrow", [100,310,100,90], "Evaporation"),
    put("fall", "arrow", [470,90,470,310], "Precipitation"),
    put("cloud", "arrow", [135,65,435,65], "Condensation"),
  ], "The water cycle includes evaporation, condensation and precipitation. Where does water collect?");
  const [rise, fall, cloud] = scene.labels;
  assert.deepEqual(scene.labels.map(l => l.lines.join(" ")), ["Evaporation", "Precipitation", "Condensation"]);
  assert.ok(rise.x > 100 && fall.x+fall.width < 470);
  assert.ok(cloud.y+cloud.height < 65 || cloud.y > 65);
});

test("sloping and vertical strokes stay clear of long labels on either side of the page", () => {
  for (const label of ["Normal force", "Wasserdampf", "Glucose uptake", "Economic growth", "Indirect object"]) {
    for (const xy of [[25,320,25,80], [575,80,575,320], [150,80,450,320], [450,80,150,320]]) {
      const { scene } = draw([put("flow", "arrow", xy, label)], "The diagram shows " + label + ".");
      const [a] = scene.labels;
      assert.deepEqual(scene.shapes[0].xy, xy);
      assert.equal(a.lines.join(" "), label);
      // The whole label must be on the same side of the straight line.
      const [x,y,u,v] = xy;
      const sides = [a.x, a.x+a.width].flatMap(p => [a.y, a.y+a.height].map(q => (u-x)*(q-y)-(v-y)*(p-x)));
      assert.ok(sides.every(n => n > 0) || sides.every(n => n < 0));
    }
  }
});

test("captions wrap within boxes and ellipses, including a separate centered text object", () => {
  for (const kind of ["box", "ellipse"]) {
    for (const separate of [false, true]) {
      const ops = [put("node", kind, [40,150,210,250], separate ? "" : "Carbon dioxide")];
      if (separate) ops.push(put("gas", "text", [125,200], "Carbon dioxide"));
      const { scene } = draw(ops, "The leaf absorbs carbon dioxide. What gas is released?");
      const [a] = scene.labels;
      assert.deepEqual(a.lines, ["Carbon", "dioxide"]);
      assert.equal(a.x+a.width/2, 125);
      assert.equal(a.y+a.height/2, 200);
      assert.ok((a.width/170)**2 + (a.height/100)**2 < 1);
    }
  }
});

test("an edit that would cover a line or point at a hidden guide leaves the last scene intact", () => {
  const task = "A book rests on a table. Describe the normal force.";
  const first = draw([
    put("normal", "arrow", [300,310,300,90], "Normal force"),
    put("left", "line", [260,10,260,390]), put("right", "line", [340,10,340,390]),
    { action: "hide", id: "left" },
  ], task);
  const saved = structuredClone(first);
  assert.doesNotMatch(JSON.stringify(first.scene), /left/u);
  assert.ok(first.scene.labels[0].x + first.scene.labels[0].width < 300);
  for (const action of ["reveal", "highlight"]) reject(() => draw([{ action, id: "left" }], task, first.document));
  assert.deepEqual(first, saved);
});

test("grid sizing can borrow room from adjacent columns and still target the right cell on edit", () => {
  const rows = [["Material", "State", "Change", "Energy", "Site"],
    ["Thermoplastic", "Solid", "Heat", "?", "Lab"], ["Thermosetting", "Solid", "Heat", "?", "Lab"]];
  const task = "Compare thermoplastic and thermosetting materials under heat.";
  const grid = { action: "grid", id: "materials", rows };
  const first = draw([grid], task);
  const next = draw([{ action: "cell", id: "materials", row: 1, column: 3, text: "Input" },
    { action: "highlight", id: "materials.2.0" }], task, first.document);
  assert.deepEqual(first.document.objects[0].rows, rows);
  const { scene } = next;
  const [focus] = scene.emphasis;
  const [x,y,u,v] = scene.shapes[10].xy;
  assert.ok(u-x > 580/5 && focus.x > x && focus.x+focus.width < u && focus.y > y && focus.y+focus.height < v);
  for (const [i, shape] of scene.shapes.entries()) {
    const [x,y,u,v] = shape.xy;
    const label = scene.labels[i];
    assert.ok(label.x > x && label.y > y && label.x+label.width < u && label.y+label.height < v);
  }
  reject(() => draw([{ ...grid, rows: [rows[0], Array(5).fill("W".repeat(60))] }], task));
});

test("quoted decimal coordinates and anchors resolve, while malformed or off-page values fail closed", () => {
  const task = "Sketch a ray and mark its endpoint.";
  const { scene, document } = draw([put("arm", "ray", ["100.25","200","75","-90"]),
    put("tip", "point", ["arm.2","arm.3"], "Tip", ["arm.2+40","275"])], task);
  assert.deepEqual(document.objects[0].xy, [100.25,200,75,-90]);
  assert.deepEqual(scene.shapes[1].xy, [100.25,275]);
  for (const bad of ["601", "-1", "600.01", "30px", "x.0", "0x20", "2e2", "", " 5", "NaN", "1 + 1"]) {
    reject(() => draw([put("mark", "point", [bad, "100"])], task));
    reject(() => draw([put("mark", "point", [30,100], "", [bad, "100"])], task));
  }
});

test("exact quarter turns on a page edge stay on that edge without tolerating real overflows", () => {
  const task = "Draw the directions along the axes.";
  for (const [angle, end] of [[180, [0,0]], [-360, [200,0]], [270, [0,300]], [-270, [0,100]]]) {
    const start = Math.abs(angle) === 270 ? [0,200] : [100,0];
    const { scene } = draw([put("arm", "ray", [...start,100,angle]),
      put("end", "point", ["arm.2","arm.3"])], task);
    assert.deepEqual(scene.shapes[1].xy, end);
  }
  reject(() => draw([put("arm", "ray", [100,0,100,179.999])], task));
  reject(() => draw([put("arm", "ray", [100,0,100.001,180])], task));
});

test("an empty equation slot preserves the unknown without authorizing changed quantities or claims", () => {
  const task = "Given f = 200 Hz. Find T.";
  const show = (value, request) => draw([put("formula", "equation", [300,180], value)], task, undefined, request);
  for (const value of ["f = 200 Hz", "T = ?", "T=?"]) {
    assert.equal(show(value).scene.labels[0].lines.join(" "), value);
  }
  for (const value of ["T = 200 Hz", "T = f", "T = ? 200 Hz", "f = -200 Hz", "200 s", "200 kHz", "Answer = ?"]) {
    reject(() => show(value));
  }
  reject(() => show("300 Hz", "I think it is 300 Hz, can you show it?"));
  for (const label of ["5 °C", "−5 °F", "−5", "−6 °C"]) {
    reject(() => draw([put("reading", "box", [30,110,210,210], label)], "The temperature is −5 °C."));
  }
});
