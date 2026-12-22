import type { AISelection } from "@knowledge/contracts";

// Keep the learner's allowance and connection. The Live voice session
// has a separate transport and model. This policy never opens a connection.
export function tutorSelection(selection: AISelection): AISelection {
  return { ...selection, model: "gpt-6.1-terra", reasoning: "medium" };
}
