# AP Physics 2 · Unit 9 · Thermodynamics

The pre-made `ap-physics-2` subject currently contains just the first unit of [AP Physics 2](https://apcentral.collegeboard.org/courses/ap-physics-2). Its six topics and nine objective codes follow the [College Board Course and Exam Description, Unit 9, printed pages 27–35](https://apcentral.collegeboard.org/media/pdf/ap-physics-2-course-and-exam-description.pdf#page=34). Knowledge supplies the explanations, examples, diagrams and questions.

For a first test of teaching with a visual, try **9.4.B**. The gas starts and ends at the same two states on both routes. Ask the learner to point out where the piston actually moves, compare the work, then explain how the heat transfers can differ. The key distinction is between energy transferred along a path and the change in energy stored by the gas.

## What the learner can investigate

| Objective | Interactive change | Reasoning to look for |
| --- | --- | --- |
| [9.1.A](../packages/backend/src/courses/ap-physics-2-9-1.json) | Change the angle of a bounce at fixed speed. | Resolve the momentum change perpendicular to the wall and connect repeated impulses to pressure. |
| 9.1.B | Overlay two argon speed distributions. | Interpret the peak, spread and overlap, then compare rms speeds when particle mass changes. |
| [9.2.A](../packages/backend/src/courses/ap-physics-2-9-2.json) | Extend a pressure trend beyond the tank readings. | Read the Celsius intercept and explain where the ideal model may break down. |
| [9.3.A](../packages/backend/src/courses/ap-physics-2-9-3.json) | Step through the temperatures of two touching blocks. | Explain how microscopic exchanges can continue when net heat flow vanishes. |
| [9.4.A](../packages/backend/src/courses/ap-physics-2-9-4.json) | Halve the atom count while doubling the kelvin temperature. | Compare total internal energy with energy per atom. |
| 9.4.B | Change the order of the vertical and horizontal legs on a pressure–volume plot. | Use the area under each path and specify who does work on whom. |
| [9.5.A](../packages/backend/src/courses/ap-physics-2-9-5.json) | Overlay heating curves for equal masses. | Infer specific heat from the slope and identify possible losses in an experiment. |
| 9.5.B | Change a conducting bar’s length or cross section. | Predict the rate while material and end temperatures stay fixed. |
| [9.6.A](../packages/backend/src/courses/ap-physics-2-9-6.json) | Remove a partition between a gas and a vacuum. | Reconcile an entropy increase with conservation of energy in an isolated box. |

## Assumptions

- Gas calculations use absolute pressure and kelvins. The 9.2 graph deliberately uses a Celsius axis to investigate absolute zero. The Maxwell–Boltzmann curves depict model data for argon at 300 K and 600 K. Students interpret the curves qualitatively and may calculate rms speeds. [Course framework, pp. 27–29](https://apcentral.collegeboard.org/media/pdf/ap-physics-2-course-and-exam-description.pdf#page=34)
- The gas is the system. In ΔU = Q + W, heat entering the gas and work done **on** it are positive. At constant external pressure, W = −Pₑₓₜ ΔV. The 9.4.B paths assume a slow, frictionless piston, with 1 kPa·L = 1 J. Expansion from 1 L to 3 L does 600 J of work on the piston at 300 kPa, or 200 J at 100 kPa. [Course framework, pp. 31–32](https://apcentral.collegeboard.org/media/pdf/ap-physics-2-course-and-exam-description.pdf#page=38)
- The heating curves use constant specific heat and no phase changes. Conduction comparisons assume steady conditions and insulated sides. Entropy stays qualitative, with a distinction between the chosen subsystem and the isolated whole. [Course framework, pp. 33–35](https://apcentral.collegeboard.org/media/pdf/ap-physics-2-course-and-exam-description.pdf#page=40)

## Preparing and checking lessons

The six topic files supply 39 concepts, 34 connections and 27 criteria. Each [lesson plan](../packages/backend/src/courses/ap-physics-2-plans.json) includes a starting fact, an investigation, a fresh problem after help, an extension and two return questions. The visual case and both return questions together address all three criteria for that objective. These are opportunities for the learner to show understanding. A single visit can focus on one of them. The [teaching priorities](../packages/backend/src/courses/ap-physics-2-intent.json) describe what the learner should be able to do independently.

From the repository root, build with Node 24 and run the offline tests.

```sh
npm run build
node --test packages/backend/test/ap-physics-2.test.mjs packages/backend/test/course.test.mjs packages/backend/test/tutor-062.test.mjs
```

The physics tests exercise all 20 display states and 18 return questions. They check plotted values, conservation relationships and work signs against the displayed quantities. A live lesson is still needed to evaluate how well the tutor uses the visual and responds to the learner.
