// Inputs for the backend contract tests and the simulator canvas rehearsal.
import { originalCanvasResource } from "../dist/tutor-canvas.js";
import { initialWork, validateGeneratedBoard, validateWork } from "../dist/tutor-board.js";

function mark(id, kind, xy, ink = "primary", group = "", label = "") {
  return { action: "put", object: { id, kind, xy, ink, group, label, at: [], fill: kind === "box" } };
}
const text = (id, x, y, label) => mark(id, "text", [x,y], "primary", "", label);
const choice = (id, label, options, initial = 0) => ({ id, label, options, initial });
const layer = (target, conditions, trace = false) => ({ target, trace,
  when: Object.entries(conditions).map(([control, equals]) => ({ control, equals })) });
const controls = (controls, layers, comparison = null) => ({ action: "interact", controls, layers, comparison });

const curve = (id, family, coefficients, ink) => ({
  action: "plot", id, ink, frame: [72,65,544,325], xMin: 0, xMax: 8, yMin: 0, yMax: 100,
  curve: { family, coefficients, tangentAt: null },
});

export const examples = [
  {
    title: "When did the candles appear?",
    description: "Lina drew the scene after one minute, one day and one week. When is the first evidence of an error?",
    operations: [
      ...[0, 300].flatMap((x, i) => [
        text("heading"+i, x+150, 48, i ? "Lina’s drawing" : "Original scene"),
        text("banner"+i, x+150, 113, "Happy birthday"),
        mark("table"+i, "line", [x+12,300,x+288,300]),
        mark("cake"+i, "box", [x+20,236,x+168,300], "orange"),
        mark("parcel"+i, "box", [x+200,220,x+277,300], "red"),
        mark("ribbon"+i, "box", [x+231,220,x+245,300], "blue"),
        ...[230,250,270,290].map(y => mark("stripe"+i+y, "line", [x+231,y,x+245,y], "blue")),
      ]),
      ...[370,414].flatMap(x => [
        mark("candle"+x, "box", [x,196,x+14,236], "blue", "candles"),
        mark("wick"+x, "line", [x+7,189,x+7,196], "primary", "candles"),
        ...[206,226].map(y => mark("band"+x+y, "line", [x,y,x+14,y], "blue", "candles")),
      ]),
      controls([choice("delay","Drawing",["One minute","One day","One week"],2),
        choice("history","History",["Original","Different first report"])],
        [layer("candles",{delay:1}),layer("candles",{delay:2}),layer("candles",{delay:0,history:1})]),
    ],
  },
  {
    title: "Right steps, wrong rehearsal",
    description: "Monday was learned first. Choose the requested and performed routes to demonstrate retroactive interference.",
    operations: [
      text("start",300,371,"Start"),text("end",300,26,"Finish"),
      ...[80,520].flatMap((x,i) => {
        const path = [300,340,300,202,x,202,x,64,300,64];
        return [mark("guide"+i,"path",path),text("day"+i,i ? 416 : 184,134,i?"Tuesday":"Monday"),
          mark("target"+i,"bar",[(i ? 416 : 184)-60,166,(i ? 416 : 184)+60,166],"orange"),
          mark("dance"+i,"path",path,"teal")];
      }),
      controls(["Requested","Performed"].map(label=>choice(label,label,["Unassigned","Monday","Tuesday"])),
        [0,1].flatMap(i=>[layer("target"+i,{Requested:i+1}),layer("dance"+i,{Performed:i+1},true)])),
    ],
  },
  {
    title:"What happens tomorrow?",
    description:"Simulated recall of word pairs. Predict the final observation, then compare the changes.",
    operations:[controls([],[],{ x:"Days since learning",y:"Learners recalling HARBOR (%)",
      maximum:100,values:[100,76,64,56,50,46,44] })],
  },
  {
    title: "Same endpoints, different stories",
    description: "These models begin and end at the same levels. How would you tell them apart with a single observation in between?",
    operations: [
      mark("vertical","arrow",[72,325,72,48]), mark("horizontal","arrow",[72,325,565,325]),
      text("time",310,364,"Time since learning"), text("amount",160,25,"Recall"),
      curve("linear","polynomial",[100,-11.71875],"orange"),
      curve("decay","exp",[100,-0.34657359028,0,0],"teal"),
      controls([choice("pattern","Model",["Constant loss","Constant fraction","Both"])],
        [layer("linear",{pattern:0}),layer("linear",{pattern:2}),
          layer("decay",{pattern:1}),layer("decay",{pattern:2})]),
    ],
  },
];

export function compile(example, id = "exercise") {
  const plan = { mode:"create", help:"givens", ...example };
  const result = originalCanvasResource(plan, example.description, { title:"Memory",criteria:[] });
  const board = { ...result.board,id };
  validateGeneratedBoard(board);
  const work = initialWork(board);
  validateWork(board,work);
  return { board, work };
}

// Pass this JSON through CANVAS_REHEARSAL on a debug simulator launch.
if (import.meta.main) {
  console.log(JSON.stringify(examples.map((example, i) => compile(example, "canvas-" + i))));
}
