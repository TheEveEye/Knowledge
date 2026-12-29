import { motion } from "../fixture.mjs";
import { invalid, valid } from "../plans.mjs";
import { checkPaper } from "./phone-carts.mjs";

// A rejected drawing must not leak its valid prefix onto the screen.
const partial = { ...valid, operations: [...valid.operations, ...invalid.operations] };
export default {
  phone: true,
  topic: { ...motion, request: "Can you draw a diagram of both carts for me?" },
  plans: [partial, partial],
  statuses: [400],
  checkPaper,
};
