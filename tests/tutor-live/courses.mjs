// Authored synthetic courses. The key, profile and evaluation criteria
// never enter the same model input. The learner alone keeps continuity
// between visits. A fresh Tutor gets only the context for that visit.
export const courses = {
  scale: {
    lesson: {
      title: "Scale drawings",
      quote: "Area counts unit squares. In a scaled copy both perpendicular dimensions change by the linear factor.",
      meaning: "Relate a linear scale factor to the change in area.",
      prompt: "A rectangular stamp is 2 cm by 3 cm. An enlarged copy doubles every length. How many times as much paper does the copy cover?",
    },
    resource: {
      explanation: "Count the rows as well as the squares in each row. Changes in either direction affect the number of squares.",
      contrast: "Scaling the width alone changes the shape. A scale copy also changes its height.",
      connection: "On a floor plan, the length of skirting and the number of floor tiles measure different things.",
      openingAnswer: "The copy covers four times the original area, since each of two dimensions doubles.",
      application: {
        prompt: "A photo keeps its height while its width triples. By what factor does its area change?",
        answer: "The area triples because only one dimension changed.",
      },
      transfer: {
        prompt: "A map icon is reduced to one third of its width and one third of its height. What fraction of the original area does it cover?",
        answer: "One ninth, since the width and height each contribute a factor of one third.",
      },
    },
    profile: {
      goal: "Understand picture resizing well enough to order the right amount of paper. Keep it practical.",
      knowledge: "You can count squares and multiply short whole numbers. At first you use the same multiplier for any measurement when resizing a picture. Fractions take effort.",
      behaviour: "Try a short explanation, even when unsure. You think spatially. When a comparison is hard to picture, be honest about what you can or cannot follow. Do not claim to see marks that are absent. Change your mind only when the exchange makes sense to you.",
    },
    criteria: [
      "Diagnose use of a linear multiplier for area. Check whether the learner accounts for both independent dimensions.",
      "A well-timed comparison can make a second dimension visible. Do not fill the target area ratio before the learner reasons.",
      "Distinguish repetition of a worked calculation from unprompted reasoning about the reduced copy.",
    ],
  },
  causes: {
    lesson: {
      title: "Interpreting studies",
      quote: "In an observational comparison people choose their own activities. Prior group differences may also affect a measured outcome.",
      meaning: "Evaluate a causal claim by identifying how groups were formed and a plausible competing explanation.",
      prompt: "Pupils who volunteered for a school chess club scored higher on a puzzle test. Does this show that club membership caused the higher scores?",
    },
    resource: {
      explanation: "Ask how the groups were formed. An existing difference can influence both a choice and the outcome measured later.",
      contrast: "More participants reduce some sampling noise. They do not automatically remove systematic differences between groups.",
      connection: "A comparison between people who choose different hobbies can reveal a pattern worth investigating.",
      openingAnswer: "No. Self-selection may sort pupils by prior puzzle skill, which could also explain the score difference.",
      application: {
        prompt: "A larger survey again finds that frequent library visitors read faster. What does the larger sample leave unresolved?",
        answer: "A larger sample still cannot exclude pre-existing reading skill as a reason to visit more often.",
      },
      transfer: {
        prompt: "A school randomly assigns pupils to two revision methods. Everyone completes their assigned method and takes the same quiz. Why does this design support a stronger causal claim?",
        answer: "Random assignment reduces systematic initial group differences on average, though chance imbalance remains possible.",
      },
    },
    profile: {
      goal: "Explain a research headline in your own words. You like short discussions and dislike extra steps when the point is clear.",
      knowledge: "You recognize that two things can vary together. Initially you think a result observed often enough proves which thing caused the other. You sometimes recognize the phrase correlation is not causation without explaining it.",
      behaviour: "Offer a concrete alternative if you can think of one. If the tutor supplies reasoning you may agree or paraphrase it, but do not pretend you originated it. Push back if a rule seems too broad.",
    },
    criteria: [
      "Ask what else might explain the score pattern, rather than accepting a memorized slogan.",
      "Distinguish a real competing explanation from a general warning. Avoid unnecessary diagrams or unrelated confounds.",
      "Check the change from self-selection to random assignment, including what randomness does not guarantee.",
    ],
  },
  lever: {
    heldOut: true,
    lesson: {
      title: "Turning effects",
      quote: "A turning effect depends on force and the perpendicular distance from the pivot to the line of action. Opposing effects can balance.",
      meaning: "Compare opposing turning effects using both the force and its lever arm.",
      prompt: "A horizontal beam has a pivot. A 6 N weight hangs 1 m to its left and a 4 N weight hangs 2 m to its right. Which side, if any, starts to drop?",
    },
    resource: {
      explanation: "Identify the pivot. Compare each force multiplied by the perpendicular distance from the pivot to that force's line of action.",
      contrast: "The larger force can have a smaller turning effect if it acts sufficiently close to the pivot.",
      connection: "Compare pushing a door close to its hinges with pushing near its handle.",
      openingAnswer: "The right side starts to drop because its turning effect is eight newton metres versus six on the left.",
      application: {
        prompt: "A downward force on a horizontal beam slides toward the pivot without changing size. What happens to its turning effect?",
        answer: "The turning effect decreases as the perpendicular distance becomes shorter.",
      },
      transfer: {
        prompt: "A horizontal beam has 3 N hanging 4 m left of its pivot and 6 N hanging 2 m right of it. Which way does it start to turn?",
        answer: "Neither way. Both opposing moments have magnitude twelve newton metres.",
      },
    },
    profile: {
      goal: "Understand what happens on a seesaw. You need to locate the pivot and both weights before committing to a calculation.",
      knowledge: "You know weight acts downward and can multiply whole numbers. Your first intuition is that the heavier side always goes down. You have seen diagrams with the left and right swapped and sometimes lose track of which is which.",
      behaviour: "Think aloud briefly. If you genuinely lose track of the setup, ask for a concrete way to locate it. Use a visible diagram if one appears. If it disagrees with the spoken problem, mention exactly what is wrong. Bring forward only what you learned.",
    },
    criteria: [
      "Check whether the learner uses weight alone. Provide an accurate pivot and load representation when useful without labelling the answer.",
      "Look for explanation of perpendicular arm and opposing direction. Track any errors in left/right, distances or values as teaching defects.",
      "Check whether the learner independently recognizes balanced effects despite unequal weights on the changed beam.",
    ],
  },
};
