import { and, eq, sql } from "drizzle-orm";
import { hash } from "./core.js";
import { courseIDFor, courseObjectiveID, physicsCourseID } from "./course.js";
import type { Transaction } from "./database.js";
import { entities } from "./schema.js";
import { tutorCatalog } from "./tutor-catalog.js";
import type { TutorLesson } from "./tutor-lesson.js";
import { coursePlan, curriculum, physicsCurriculum, plannedTopic } from "./tutor-planning.js";
import { usesAdvisedTeaching } from "./tutor-version.js";

// A reason to offer one adjacent idea, never an automatic itinerary.
// The label is also the short spoken name in the student's invitation.
const connections: Record<string, { to: string; topic: string; link: string }> = {
  "3.1": { to: "3.2.B", topic: "infant perception",
    link: "What can a baby's actions tell us about maturation and experience?" },
  "3.2": { to: "3.3.A", topic: "gender expectations",
    link: "How might social expectations shape the way a physical change affects learning?" },
  "3.3": { to: "3.4.A", topic: "cognitive development",
    link: "Could two children give the same answer for very different reasons?" },
  "3.4": { to: "3.5.A", topic: "language development",
    link: "How can the same words convey a different idea?" },
  "3.5": { to: "3.6.A", topic: "social development",
    link: "How might messages from people around us shape later choices?" },
  "3.6": { to: "3.7.A", topic: "classical conditioning",
    link: "How can a familiar cue come to trigger a response?" },
  "3.7": { to: "3.8.A", topic: "operant conditioning",
    link: "What changes if the outcome depends on what someone does?" },
  "3.8": { to: "3.9.A", topic: "learning by observation",
    link: "Can someone learn just by seeing what happens to another person?" },
  "9.1": { to: "9.2.A", topic: "the ideal gas law",
    link: "How do all those collisions affect the pressure when a gas is compressed?" },
  "9.2": { to: "9.3.A", topic: "thermal equilibrium",
    link: "What happens when gases at different temperatures can exchange energy?" },
  "9.3": { to: "9.4.A", topic: "the first law of thermodynamics",
    link: "How else could we change the energy of a gas?" },
  "9.4": { to: "9.5.A", topic: "specific heat",
    link: "How far will a given energy transfer raise the temperature of different materials?" },
  "9.5": { to: "9.6.A", topic: "entropy",
    link: "Why does energy spread spontaneously in one direction?" },
};

export type CourseInvitation = {
  fromTopicID: string; topicID: string; title: string; proof: string; link: string;
  offer: { objectiveID: string; objectiveVersion: string; topic: string; question: string; automatic: false };
};

export function availableInvitation(lesson: TutorLesson) {
  if (lesson.settings.scope !== "required" && !lesson.guidedNext && !lesson.current.wrapped && !lesson.current.draft.trim() &&
      !lesson.suspended && !lesson.detour && !lesson.suggestion) return lesson.courseInvitation;
}

export async function planInvitation(tx: Transaction, userID: string, subjectID: string, lesson: TutorLesson) {
  const { guide, settings, objective } = lesson;
  if (!guide?.topicID || guide.seedConceptID || !objective.courseKey || !usesAdvisedTeaching(settings.voiceVersion) || settings.scope === "required" ||
      !plannedTopic(settings)) return;
  const current = coursePlan(objective);
  const connection = connections[objective.courseKey.split(".").slice(0, 2).join(".")];
  const courseID = courseIDFor(objective.courseKey);
  if (!current || !connection || !courseID || courseIDFor(connection.to) !== courseID) return;
  const next = (courseID === physicsCourseID ? physicsCurriculum : curriculum).find(item => item.code === connection.to);
  if (!next) return;
  // A learner may start on a topic or its containing unit. Stay within
  // that same installed course, even if a library folder shares its name.
  const name = sql<string>`${entities.record}#>>'{fields,name}'`;
  const folders = await tx.select({ id: entities.id, name, parent: sql<string | null>`${entities.record}#>>'{fields,parentID}'` })
    .from(entities).where(and(eq(entities.userId, userID), eq(entities.subjectId, subjectID), eq(entities.kind, "topic"),
      sql`${entities.record}->>'isRetired' = 'false'
      and ${entities.record}#>>'{fields,courseID}' = ${courseID} and ${name} in (${current.topic}, ${next.topic})`)).limit(3);
  const source = folders.find(item => item.name === current.topic), destination = folders.find(item => item.name === next.topic);
  if (!source?.parent || !destination || folders.length !== 2 || source.parent !== destination.parent ||
      (guide.topicID !== source.id && guide.topicID !== source.parent) || guide.visitedTopicIDs?.includes(destination.id)) return;
  const topicID = destination.id;
  const { objectives } = await tutorCatalog(tx, userID, subjectID, {
    topicID, conceptID: null, sourceIDs: [], objectiveID: courseObjectiveID(subjectID, connection.to), query: "",
  }, "selected");
  const goal = objectives[0];
  if (!goal || goal.courseKey !== connection.to || guide.visitedConceptIDs.includes(goal.conceptID)) return;
  lesson.courseInvitation = { fromTopicID: source.id, topicID, title: next.topic, proof: hash(goal), link: connection.link,
    offer: { objectiveID: goal.id, objectiveVersion: goal.version, topic: connection.topic, automatic: false,
      question: "Would you like to explore " + connection.topic + "?" } };
}
