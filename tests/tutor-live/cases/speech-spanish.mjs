import { letter } from "../fixture.mjs";
import { journey } from "../plans.mjs";

const fragments = ["¿Podrías dibujar", " el recorrido de la carta", " en mi cuaderno?"];
export default {
  topic: {
    ...letter,
    prompt: "Mira escribe una carta a Joel y él se la pasa a Sam. ¿Quién escribió la carta?",
    request: fragments.join(""),
    followUp: "¿Quién recibió la carta y luego se la pasó a Sam?",
    answer: "Joel recibió la carta de Mira y se la pasó a Sam.",
  },
  fragments,
  plans: [journey],
  statuses: [200],
  finish: "Termina la sesión, por favor.",
};
