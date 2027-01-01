import { spokenTokens, type SpokenToken } from "./tutor-spoken-math.js";

// Equivalence is intentionally narrow. Change the question frame, never
// drop a word from the actual givens or compare bags of mathematical terms.
// Each substitution preserves the first offset in the original dialogue.
const frames: [RegExp, string][] = [
  [/^what (?:does|would) (?:that|this|it) (?:tell (?:us|you|me)|say|imply|mean) (?:about|for)$/, "what implies"],
  [/^what (?:can|could) (?:we|you) (?:say|conclude|infer) (?:about|regarding)$/, "what implies"],
  [/^how (?:would|could|can|do) (?:you|we) (?:describe|explain)$/, "how explain"],
  [/^what (?:will|would|does) (?:that|this|it) (?:be|become)$/, "what result"],
  [/^(?:at (?:that|this) (?:instant|moment)|at (?:that|this) point in time)$/, "at that moment"],
  [/^(?:(?:comes|gets) closer (?:and closer )?to|approaches|tends to)$/, "approaches"],
  [/^(?:given that|knowing that|assuming that|if)$/, "if"],
  [/^(?:on|from) both sides of$/, "both sides of"],
  [/^what is (?:that|this|its)$/, "what is this"],
];

function frame(tokens: SpokenToken[]) {
  const out: SpokenToken[] = [];
  for (let i = 0; i < tokens.length;) {
    // Keep the entire noun phrase in order when switching between
    // "whether … exists" and "the existence of …".
    if (tokens[i]?.value === "whether") {
      const end = tokens.findIndex((t, j) => j > i && j <= i + 6 && t.value === "exists");
      if (end > i + 1 && tokens.slice(i + 1, end).every(t => /^\p{L}+$/u.test(t.value))) {
        out.push({ value: "existence", start: tokens[i]!.start }, { value: "of", start: tokens[i]!.start },
          ...tokens.slice(i + 1, end));
        i = end + 1;
        continue;
      }
    }
    let consumed = 0;
    for (let n = Math.min(7, tokens.length - i); n > 0; n--) {
      const phrase = tokens.slice(i, i + n).map(t => t.value).join(" ");
      const match = frames.find(([pattern]) => pattern.test(phrase));
      if (!match) continue;
      out.push({ value: "frame:" + match[1], start: tokens[i]!.start });
      consumed = n;
      break;
    }
    if (!consumed) out.push(tokens[i]!);
    i += consumed || 1;
  }
  return out;
}

// In a two-event case, “The X then …” and “then the X …” can
// describe the same second event. Require the exact repeated subject and
// compare the original wording, not normalized tokens. In particular do
// not move “then” across a verb, a condition or another event, or combine
// this allowance with a second paraphrase.
export function sequencedStart(text: string, planned: string) {
  if (text.length > 2000 || planned.length > 1000 || text.length < planned.length ||
      /\b(?:if|unless|otherwise|until)\b/iu.test(planned) || planned.match(/\bthen\b/giu)?.length !== 1) return null;
  const match = /^((?:[Aa]n?|[Tt]he) ([a-z]+) [^.!?]+)\. The \2 then ([^.!?]+\. [^.!?]+\?)$/u.exec(planned);
  if (!match) return null;
  const start = text.length - planned.length;
  const opening = match[1]!, rest = " the " + match[2] + " " + match[3];
  const actual = text.slice(start);
  if (actual[0]!.toLowerCase() !== opening[0]!.toLowerCase() ||
      actual.slice(1, opening.length) !== opening.slice(1)) return null;
  const second = actual.slice(opening.length);
  return second === ", then" + rest || second === ". Then" + rest ? start : null;
}

export function equivalentStart(text: string, expected: SpokenToken[]) {
  if (expected.length < 5 || text.length > 2000 || !/[?？؟]\s*$/u.test(text)) return null;
  return suffixStart(text, frame(spokenTokens(text)), frame(expected), 3);
}

export function suffixStart(text: string, actual: SpokenToken[], target: SpokenToken[], minimum: number) {
  const first = actual.length - target.length;
  if (target.length < minimum || first < 0 || target.some((t, i) => t.value !== actual[first + i]?.value)) return null;
  const start = actual[first]!.start;
  // Matching "one" inside the expansion of "21" would change a given.
  if (actual[first - 1]?.start === start) return null;
  return /(?:^|\s)(?:the|a|an)\s+$/iu.exec(text.slice(0, start))?.index ?? start;
}

const plain = (s: string) => s.toLowerCase().replace(/[’‘]/gu, "'").replace(/\s+/gu, " ").trim();
const introductory = /^(?:(?:and )?(?:now|next|okay|so)[, ]+)?(?:(?:let's |let us )?(?:suppose|imagine|consider|assume)(?: that)?|here's (?:the |a )?(?:next )?(?:question|case|scenario)|nehmen wir an|angenommen)$/iu;

// A label is data. Never interpolate a topic into a pattern or accept
// arbitrary text between a topic name and a question.
export function naturalLead(intro: string, topic: string) {
  const line = plain(intro);
  if (!line || /["«»“”]/u.test(line)) return false;
  if (introductory.test(line)) return true;
  const name = plain(topic);
  if (!name) return false;
  const first = line.replace(/^(?:(?:now|next|okay|so)[, ]+)?(?:for|on|about|as for|moving on to|let's look at|next up|now for|bei|zum thema) /u, "");
  if (first === line || !first.startsWith(name)) return false;
  const rest = first.slice(name.length);
  return !rest || /^[, ]/u.test(rest) && (!rest.replace(/^[, ]+/u, "") || introductory.test(rest.replace(/^[, ]+/u, "")));
}

// Live can repeat the name of an earlier board, including one no longer
// in the transcript. Recognize the presentation wording independently of
// its destination. A reference to a feature of this board isn't a switch.
export function presentationCue(text: string, known: readonly string[]) {
  const end = text.trimEnd().replace(/[.!。！]+$/u, "");
  const clause = end.slice(-241).split(/[.!。！:：—–]/u).at(-1)?.trimStart();
  if (!clause || clause.length > 240) return null;
  const start = end.length - clause.length;
  const line = plain(clause).replace(/^(?:(?:so|okay|right|now|then|and now|next|exactly|correct)[, ]+){1,2}/u, "");
  const action = /^(?:let'?s|let us|we'll|we will|time to) (?:go (?:on )?to|move (?:on )?to|turn to|switch to|tackle|(?:take a )?look at|try|take|use|work on|start|explore|consider|discuss) /u;
  const promise = /^(?:(?:i'll|i will|let me) (?:show|bring up|open|draw|put up)|here(?:'s| is)) (?:you )?/u;
  const direct = action.test(line);
  if (!direct && !promise.test(line)) return null;
  const rest = line.replace(direct ? action : promise, "").replace(/ (?:now|together)$/u, "");
  const target = rest.replace(/ on (?:the|your) (?:screen|board)$/u, "");
  const surface = target !== rest;
  const visual = /^(?:(?:a|the|our) )?(?:next|new|another|following|different) (?:graph|diagram|board|workspace|table|plot|chart|sketch|drawing|visual)$/u.test(target);
  const next = /^(?:the |our )?next (?:task|example|exercise|problem|question|part|case|activity)$/u.test(target);
  const named = surface && target.length <= 100 && /\p{L}/u.test(target) && !/["“”«»?？؟;]/u.test(target) &&
    (known.some(name => plain(name) === target) ||
      !/^(?:a|an|the|this|that|these|those|it|your|our|my|what|how|where|why|which|whether|if|current|same|previous|last|existing|point|line|row|item|step)\b/u.test(target));
  if (!visual && !(direct && (next || named))) return null;
  return { start, target, direct, surface, board: surface || visual };
}

// Verification is narrower than detection. A named visual needs the
// reserved name and display wording. Only a further case on the same
// objective uses the generic graph cue. The caller also checks release.
export function announcedStep(text: string, topic: string, visual: boolean) {
  const cue = presentationCue(text, [topic]);
  if (!cue?.direct || visual !== cue.board) return null;
  if (!visual) return /^(?:the |our )?next question$/u.test(cue.target) ? cue.start : null;
  const name = plain(topic);
  return (name ? cue.surface && cue.target === name : /^(?:the |our )?next graph$/u.test(cue.target)) ? cue.start : null;
}

export const goalWords = (s: string) => s.normalize("NFC").toLowerCase().replace(/[’‘]/gu, "'")
    .replace(/(?<=\p{L})[-‐‑](?=\p{L})/gu, " ").replace(/[,\s]+/gu, " ").trim();

// Match the last spoken question. Mentioning the topic does not offer a switch.
export function offeredGoal(text: string, topic: string) {
  const spoken = goalWords(text).replace(/[.!?。！？]+$/u, "");
  const name = goalWords(topic);
  const index = spoken.lastIndexOf(" " + name);
  const invitation = spoken.slice(0, index).split(/[.!?。！？]\s+/u).at(-1) ?? "";
  return index > 0 && /^(?:| next| now| weitermachen| übergehen| wechseln)$/u.test(spoken.slice(index + 1 + name.length)) &&
    /^(?:(?:now|so|okay|ok|great|also) )?(?:(?:want to|do you want to|would you like to|ready to|are you ready to|shall we|should we|can we) (?:move on to|go on to|switch to|continue with|continue to|try another part of|explore|tackle|try|study|start|cover)|want another part of|(?:are you )?ready for(?: another part of)?|bist du bereit für|bereit für|(?:sollen wir|wollen wir|möchtest du) (?:jetzt )?(?:mit|zu))$/u.test(invitation);
}
