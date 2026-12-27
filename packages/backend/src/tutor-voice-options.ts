import { z } from "zod";

export const tutorLiveModel = "gpt-live-1.2";

export const tutorVoiceOptions = z.strictObject({
  voice: z.enum([
    "aabha", "alloy", "ash", "bailin", "ballad", "beacon", "bossa", "brise", "calandria", "cedar",
    "cinder", "compas", "coral", "delta", "destello", "echo", "flitz", "gleam", "halo", "harema",
    "hornero", "juni", "lino", "luciernaga", "marin", "meridian", "nader", "nira", "noeul", "nuri",
    "orkun", "pearl", "quartz", "ripple", "sage", "sandeul", "senda", "shida", "shimmer", "sillage",
    "stone", "tanyang", "tempo", "verse", "vesper", "willow", "yaz", "yomna",
  ]),
  tone: z.enum(["calm", "natural", "warm", "enthusiastic"]),
  speed: z.enum(["slower", "normal", "faster"]),
  timing: z.enum(["low", "medium", "high"]),
});
export type TutorVoiceOptions = z.infer<typeof tutorVoiceOptions>;

// Keep the default teaching prompt intact. Only fixed delivery directions
// can enter the instructions, independently of teaching and feedback.
export function tutorDelivery(options: TutorVoiceOptions) {
  const tone = {
    natural: "",
    calm: "Use a calm, steady, reassuring voice with gentle emphasis.",
    warm: "Sound warm, interested and friendly with expressive, conversational inflection.",
    enthusiastic: "Sound lively and excited about the ideas. Soften your energy when the learner struggles.",
  }[options.tone];
  const speed = {
    normal: "",
    slower: "Articulate more slowly and deliberately, with short natural pauses.",
    faster: "Speak briskly and clearly. Keep numbers and unfamiliar terms distinct.",
  }[options.speed];
  return [tone, speed].filter(Boolean).join(" ");
}
