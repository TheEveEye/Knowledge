import { letter } from "../fixture.mjs";
import { invalid, journey } from "../plans.mjs";
import { checkPaper } from "./phone-carts.mjs";

// A long question should leave room for the repaired figure on a phone.
export default {
  phone: true,
  topic: {
    ...letter,
    prompt: "Mira writes a letter about the school trip and hands it to Joel at lunch. Joel reads it, puts it back in its envelope and passes it to Sam after school. Whose words does Sam read?",
    request: "Could you draw a diagram showing who passed the letter to whom?",
  },
  plans: [{ ...journey, operations: invalid.operations }, journey],
  statuses: [200],
  expectedShapes: 5,
  checkPaper,
};
