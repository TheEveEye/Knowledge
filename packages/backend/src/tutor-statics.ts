import { quantities, unit } from "./tutor-beam.js";

// Geometry comes from the stated quantities. Never solve for a missing
// value to choose an angle, a length or a force arrow on the page.
export type Balance = {
  kind: "rope" | "weight";
  force: string;
  distance: string;
  degrees: number | undefined;
  torque: string;
};

const atPivot = /^(?:away )?from (?:the |a |its )?(?:pivot|hinge|fulcrum)\b/u;
const ambiguous = /\b(?:another|additional|extra|second|left|right|above|below|upward|clockwise|anticlockwise|counter ?clockwise|cw|ccw|signed|sign|direction|negative|positive|rotate|inclined|sloped|slanted|vertical bar|spring|friction|end|masses|weights|forces|ropes|cables|moment arm|lever arm|perpendicular distance|centre of mass|center of mass|line of action|plus|minus|oblique|upwards?|reversed)\b/u;
const badValue = /[-−+]\s*\d|\d\s*[/⁄×*^x÷,]\s*\d|\b(?:not|never|unless|except|approximately|about to|between \d|almost|nearly|hundred|thousand|half|quarter|(?<!a |the )point \d|might|possibly|may|or|obtuse|through|load|loads|strings|couple|counterweight|pivots)\b/u;
const body = "(?:beam|bar|lever|rod|position vector|radius vector)";
const ropeAngle = new RegExp("(?:°|degrees?) (?:angle )?(?:to|with|above|from|relative to) (?:the |a |its )?" + body + "\\b", "u");

// The newton-metre unit is already normalized to "torque". Keep the
// distinction from a force in newtons even when all the numbers coincide.
export function balanceSetup(task: string, followup: string): Balance | undefined {
  if (!/\b(?:pivot|fulcrum|hinge)\b/u.test(task) || ambiguous.test(task + " " + followup) ||
      badValue.test(task + " " + followup) || /\b(?:mass|kg|lb|km|scaled torque|net torque|claim|claims|says|supposedly)\b/u.test(task)) return;
  const rope = /\b(?:rope|cable|cord)\b/u.test(task);
  const target = Array.from(task.matchAll(/(?<![\d.,])(\d+(?:\.\d+)?)\s*torque\b/gu));
  if (target.length !== 1 || !/\b(?:weight|force|tension|rope|cable|cord)\b/u.test(task)) return;
  const torque = target[0]![1]!;
  if (torque.length > 7 || !(Number(torque) > 0)) return;
  // A repeated sin θ given in the question is not a second angle.
  const source = task.replace(/\bsin(?:e)?(?: of)?\s*(\d+(?:\.\d+)?)\s*(?:°|degrees?)(?:\s*(?:=|is)\s*[\d.]+)?/gu,
    (match, a: string) => task.slice(0, task.indexOf(match)).match(/(\d+(?:\.\d+)?)\s*(?:°|degrees?)/u)?.[1] === a ? "" : match);
  const measures = quantities(source);
  const forces = measures.filter(m => unit(m[2]!) === "N");
  const lengths = measures.filter(m => m[2]!.includes("m"));
  const angles = measures.filter(m => unit(m[2]!) === "°");
  // One, and only one, requested unknown. A later question can veto
  // the diagram but never supplies geometry the task did not give.
  if (measures.length !== 2 || source.match(/\d+(?:\.\d+)?/gu)?.length !== 3 ||
      forces.length > 1 || lengths.length > 1 || angles.length > 1 ||
      measures.some(m => m[1]!.length > 7 || !(Number(m[1]) > 0)) ||
      (followup && !task.includes(followup) && /\d|\b(?:another|instead|change|move|now|replace)\b/u.test(followup))) return;
  const [force] = forces, [distance] = lengths, [angle] = angles;
  const degrees = angle ? Number(angle[1]) : undefined;
  if (distance && !atPivot.test(source.slice(distance.index + distance[0].length).trimStart())) return;
  if (degrees !== undefined && !(degrees >= 15 && degrees <= 90)) return;
  if (rope) {
    if (!/\b(?:tension|balanc\w*|equilibrium|rope force|cable force)\b/u.test(source) ||
        /\b(?:vertical|down|downwards?|horizontal force|pulley|wall)\b/u.test(source) ||
        (angle && !ropeAngle.test(source)) ||
        (force && !/\b(?:rope|cord|cable|tension)\b[^.!?;]*\d+\s*(?:n|newtons?)\b/u.test(source))) return;
  } else {
    if (!/\b(?:weight|downward force)\b/u.test(source) || /\b(?:horizontal|tension)\b/u.test(source)) return;
    if (angle && !/(?:°|degrees?) (?:to|with|from) (?:the |its )?(?:position vector|radius vector|weight|downward force|bar|rod)\b/u.test(source)) return;
  }
  if (!force && !(rope ? /\b(?:tension|rope force|cable force|force in the (?:rope|cable))\b/u :
    /\b(?:what|find|calculate|determine|unknown|how (?:large|heavy|much))\b[^.!?]*\b(?:weight|force)\b/u).test(source)) return;
  if (!distance && !/\b(?:how far|(?:what|the|unknown|which) distance|where (?:must|should|does))\b/u.test(source)) return;
  if (!angle && (!/\bacute\b/u.test(source) || !/\bangle\b/u.test(source) ||
      !/\b(?:find|what|determine|calculate|solve|work out)\b/u.test(source) ||
      (rope ? !/\b(?:bar|beam|rod)\b/u.test(source) : !/\b(?:position vector|radius vector|to the weight|to the force)\b/u.test(source)))) return;
  if (!angle && force && distance) {
    const scale = unit(distance[2]!);
    const maximum = Number(force[1]) * Number(distance[1]) / (scale === "mm" ? 1000 : scale === "cm" ? 100 : 1);
    // At or above the maximum torque there is no acute-angle solution.
    if (Number(torque) >= maximum) return;
  }
  return { kind: rope ? "rope" : "weight", torque: torque + " N·m",
    force: force ? force[1] + " N" : rope ? "T" : "F",
    distance: distance ? distance[1] + " " + unit(distance[2]!) : "r", degrees };
}
