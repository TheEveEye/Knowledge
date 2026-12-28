// Keep units, labels and locations together. Distances are compared in
// metres but drawn with exactly the unit supplied by the exercise.
export const quantities = (text: string) => [...text.matchAll(/(?<![\p{L}\d.,+-])(\d+(?:\.\d+)?)\s*(newtons?|n|(?:centi|milli)?met(?:er|re)s?|[cm]?m|degrees?|°)(?![\p{L}\d/])/gu)];
export const unit = (s: string) => s.startsWith("n") ? "N" : s.startsWith("c") ? "cm" :
  s.startsWith("milli") || s === "mm" ? "mm" : s.startsWith("m") ? "m" : "°";

type Load = { side: "left" | "right"; pivot: string; direction: 1 | -1; metres?: number; distance: string; force: string | undefined };
export type Beam = { left: Load; right: Load };

// A location must be measured from the pivot, never the end of the
// beam, the other load or an unspecified origin. The neighbouring force
// and direction must belong to this same clause, in either word order.
function pointLoad(clause: string, common: string): Load | undefined {
  if ((clause.match(/\b(?:weight|force|mass|load)\b/gu)?.length ?? 0) > 1) return;
  const values = quantities(clause);
  const position = values.find(m => m[2]!.includes("m"));
  const force = values.find(m => unit(m[2]!) === "N");
  const missing = /\b(?:unknown distance|how far|(?:what|which) distance)\b/u.exec(clause);
  const anchor = position ?? missing;
  if (!anchor || position && missing || values.length !== (force ? 1 : 0) + (position ? 1 : 0) ||
      values.some(m => Number(m[1]) <= 0)) return;
  const after = clause.slice(anchor.index + anchor[0].length).trimStart();
  const relation = /^(?:(?:to|on) )?(?:the )?(left|right) of (?:the |a |its )?((?:pivot|fulcrum|hinge)(?: [a-z0-9]\b)?)\b/u.exec(after);
  if (!relation || clause.match(/\b(?:left|right)\b/gu)?.length !== 1) return;
  const side = relation[1] === "left" ? "left" : "right";
  const unknown = /\b(?:(?:unknown|what|which) (?:(?:upward|downward) )?(?:force|weight)|(?:force|weight) of unknown magnitude)\b/u.test(clause);
  if (unknown === !!force) return;
  const description = common + " " + clause;
  const up = /\bup(?:wards?)?\b/u.test(description);
  const down = /\b(?:down(?:wards?)?|weights?|hangs?|hanging)\b/u.test(description);
  if (up === down) return;
  if (!position) return { side, pivot: relation[2]!, direction: down ? 1 : -1, distance: "r", force: force?.[1] };
  const u = unit(position[2]!);
  const metres = Number(position[1]) / (u === "mm" ? 1000 : u === "cm" ? 100 : 1);
  return { side, pivot: relation[2]!, direction: down ? 1 : -1, metres, distance: position[1]! + " " + u, force: force?.[1] };
}

export function beamLoads(givens: string, ask: string): Beam | undefined {
  const frame = /\b(?:horizontal (?:beam|bar|lever|rod|plank|seesaw)|(?:beam|bar|lever|rod|plank|seesaw) (?:is |lies |rests )?horizontal(?:ly)?)\b/u;
  if (!frame.test(givens) || /\b(?:beam|bar|lever|rod|plank|seesaw|horizontal(?:ly)?)\b/u.test(givens.replace(frame, "")) ||
      /\b(?:sloped|sloping|diagonal(?:ly)?|oblique|inclined|angle|through|leftwards?|rightwards?|sideways|no|non|not|without|neither|nor|cannot|also)\b/u.test(givens) ||
      /\b(?:pivots|fulcrums|hinges|other end|opposite side|another|additional|extra|third|counterweight|tension|friction|springs?|pushes|pulls|own weight|new orientation)\b/u.test(givens + " " + ask)) return;
  if (!givens.includes(ask.trim()) && /\b(?:up|down|upwards?|downwards?|vertical|horizontal)\b/u.test(ask)) return;
  const heading = /\b(?:2|both) (?:vertical )?(?:(?:upward|downward) )?(?:forces|weights)\b/u.exec(givens)?.[0] ?? "";
  // Only a framing clause may precede the pair. Do not ignore a third
  // statement or zip up separate lists of forces and distances.
  const parts = givens.replace(heading, "").split(/\.(?!\d)|[;:]|\b(?:and|while|whereas)\b/u).map(s => s.trim()).filter(Boolean);
  const tail = parts.at(-1);
  if (tail && quantities(tail).length > 2) parts.splice(-1, 1, ...tail.split(","));
  const second = parts.pop(), first = parts.pop();
  if (!first || !second || parts.some(s => /\b(?:left|right|end|weights?|forces?|loads?|masses?|hangs?|hanging|unknown)\b|\d/u.test(s))) return;
  const a = pointLoad(first, heading), b = pointLoad(second, heading);
  if (!a || !b || a.side === b.side || a.pivot !== b.pivot) return;
  // Only draw a symbolic distance for an explicit equilibrium question
  // with both forces known. Never solve for the missing position.
  if (!a.metres || !b.metres) {
    if (!a.force || !b.force || !a.metres && !b.metres || a.direction !== b.direction ||
        !/\b(?:how far|distance|where)\b/u.test(ask) || !/\b(?:balanc\w*|equilibrium)\b/u.test(givens + " " + ask)) return;
  }
  if (!a.force && !b.force) return;
  if ((!a.force || !b.force) && !/\b(?:what|find|determine|calculate|how much)\b.*\b(?:force|weight|weigh)\b/u.test(ask)) return;
  return a.side === "left" ? { left: a, right: b } : { left: b, right: a };
}
