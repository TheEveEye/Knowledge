import { checkPaper } from "./phone-carts.mjs";

// A compact model response should reach the phone as an ordinary editable
// diagram. Keep speech moving while generation is still in flight.
export default {
  phone: true, delegated: true,
  topic: {
    title: "Learned cues",
    quote: "A cue can elicit a response after it repeatedly predicts food.",
    meaning: "Use a cue’s history to explain a learned response.",
    prompt: "A bell always rings just before dinner. What could the bell come to predict?",
    request: "I think it has something to do with hearing the bell.",
    delegation: "Let's look at the difference the pairing could make.",
    followUp: "What might happen when the bell rings alone?",
    fallback: "Let's think about the bell by itself.",
    answer: "The dog might salivate because the bell predicted dinner.",
  },
  plans: [{
    mode:"create", title:"Dinner bell", description:"", help:"hint",
    operations:[{action:"flow", paths:[["Bell and food","Salivation"],["Bell alone","?"]]}],
  }],
  expectedShapes: 6, statuses: [200], checkPaper,
  whileDrawing: " Think about what usually comes next.",
};
