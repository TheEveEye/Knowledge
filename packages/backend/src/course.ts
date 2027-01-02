import { randomUUID } from "node:crypto";
import { courseIDs, type CourseID, type JSONObject, type LearningObjective, type LibraryEntity } from "@knowledge/contracts";
import { DomainError, hash, requireValue } from "./core.js";
import themes from "./courses/ap-psychology-3-1.json" with { type: "json" };
import physicalDevelopment from "./courses/ap-psychology-3-2.json" with { type: "json" };
import gender from "./courses/ap-psychology-3-3.json" with { type: "json" };
import cognition from "./courses/ap-psychology-3-4.json" with { type: "json" };
import language from "./courses/ap-psychology-3-5.json" with { type: "json" };
import socialDevelopment from "./courses/ap-psychology-3-6.json" with { type: "json" };
import classicalConditioning from "./courses/ap-psychology-3-7.json" with { type: "json" };
import operantConditioning from "./courses/ap-psychology-3-8.json" with { type: "json" };
import learning from "./courses/ap-psychology-3-9.json" with { type: "json" };
import kineticTheory from "./courses/ap-physics-2-9-1.json" with { type: "json" };
import idealGas from "./courses/ap-physics-2-9-2.json" with { type: "json" };
import thermalEquilibrium from "./courses/ap-physics-2-9-3.json" with { type: "json" };
import firstLaw from "./courses/ap-physics-2-9-4.json" with { type: "json" };
import specificHeat from "./courses/ap-physics-2-9-5.json" with { type: "json" };
import entropy from "./courses/ap-physics-2-9-6.json" with { type: "json" };

export { courseIDs, type CourseID };
export const courseID = "ap-psychology";
export const physicsCourseID = "ap-physics-2";
export const topics = [themes, physicalDevelopment, gender, cognition, language, socialDevelopment,
  classicalConditioning, operantConditioning, learning];
export const physicsTopics = [kineticTheory, idealGas, thermalEquilibrium, firstLaw, specificHeat, entropy];
const courses = {
  [courseID]: { title: "AP Psychology", unit: 3, topics },
  [physicsCourseID]: { title: "AP Physics 2", unit: 9, topics: physicsTopics },
};
type Topic = typeof courses[CourseID]["topics"][number];
type Objective = Topic["objectives"][number];

// Course keys also identify lesson plans and prior evidence. Never silently
// resolve an ambiguous objective to whichever course was registered first.
const objectives = new Map<string, { courseID: CourseID; topic: Topic; spec: Objective }>();
for (const id of courseIDs) {
  for (const topic of courses[id].topics) for (const spec of topic.objectives) {
    if (objectives.has(spec.code)) throw new Error("Duplicate course objective " + spec.code);
    objectives.set(spec.code, { courseID: id, topic, spec });
  }
}
export const courseIDFor = (code: string) => objectives.get(code)?.courseID;
export const courseObjectiveID = (subjectID: string, code: string) => hash([subjectID, requireValue(courseIDFor(code)), code]);

const segment = (topic: Topic, key: string) => topic.topic.split(" ")[0] + "/" + key;
const connectionKey = (link: Topic["connections"][number]) => link.from + "/" + link.to;
const topicText = (topic: Topic) => [
  { id: segment(topic,"overview"), section: topic.topic, text: topic.overview },
  ...topic.concepts.map(c => ({ id: segment(topic,c.id), section: c.title, text: c.description })),
  ...topic.connections.map(c => ({ id: segment(topic,connectionKey(c)), section: "Connection", text: c.explanation })),
];

function objective(topic: Topic, spec: Objective, subjectID: string, sourceID: string, conceptIDs: string[]): LearningObjective {
  const id = courseObjectiveID(subjectID,spec.code);
  const criteria = spec.criteria.map(({ meaning, support }) => ({
    id: hash([id,meaning]), meaning,
    evidence: support.map(key => ({ sourceID, segmentID: segment(topic,key),
      quote: requireValue(topic.concepts.find(c => c.id === key)).description })),
  }));
  return {
    id, courseKey: spec.code, version: hash([id,criteria,conceptIDs,spec.resource,spec.visual]),
    title: spec.title, dimension: "analysis", teachingIntent: spec.resource.explanation,
    demonstrationForms: ["Explain a scenario", "Interpret evidence"], criteria,
    conceptID: requireValue(conceptIDs[0]), conceptIDs, materialIDs: conceptIDs, prerequisiteConceptIDs: [],
  };
}

// Publish only new topics. A later addition gets its own source so the
// original passages, objectives and student history keep their identities.
export function prepareCourse(subjectID: string, existing: LibraryEntity[] = [], course?: CourseID) {
  const saved = existing.filter(r => r.kind === "topic" && r.fields.courseID);
  const selected = course ?? courseIDs.find(id => id === saved[0]?.fields.courseID) ?? courseID;
  if (saved.some(r => r.fields.courseID !== selected)) {
    throw new DomainError("INVALID_COURSE", "A different course is already installed in this subject.");
  }
  const { title: courseTitle, unit, topics } = courses[selected];
  const records: LibraryEntity[] = [], goals: LearningObjective[] = [];
  const sourceID = randomUUID();
  function add(kind: LibraryEntity["kind"], fields: JSONObject) {
    const id = randomUUID();
    records.push({ id, subjectID, kind, fields, isRetired:false, redirectID:null, protectedFields:[] });
    return id;
  }
  const installed = new Map(saved.map(r => [r.fields.name, r]));
  const parents = new Map<string,string>();
  for (const topic of topics) {
    const parentID = installed.get(topic.topic)?.fields.parentID;
    if (typeof parentID === "string") parents.set(topic.unit, parentID);
  }
  const added: Topic[] = [];
  for (const [sortOrder,topic] of topics.entries()) {
    if (installed.has(topic.topic)) continue;
    added.push(topic);
    const parentID = parents.get(topic.unit) ?? add("topic", { name:topic.unit, parentID:null, sortOrder });
    parents.set(topic.unit,parentID);
    const topicID = add("topic", { name:topic.topic, parentID, sortOrder, courseID:selected });
    const origin = (key: string, quote: string) => ({ sourceIDs:[sourceID],
      evidence:[{ sourceID, segmentID:segment(topic,key), quote }] });
    const ids = new Map<string,string>();
    for (const c of topic.concepts) {
      const conceptID = add("concept", { name:c.title, aliases:[], explanation:c.description, ...origin(c.id,c.description) });
      add("placement", { topicID, conceptID, isLocked:true, reason:topic.topic });
      ids.set(c.id,conceptID);
    }
    const lookup = (key: string) => requireValue(ids.get(key));
    for (const c of topic.connections) add("connection", {
      fromConceptID:lookup(c.from), toConceptID:lookup(c.to), kind:"relatedTo", explanation:c.explanation,
      supportingFactIDs:[], courseID:selected, ...origin(connectionKey(c),c.explanation),
    });
    for (const spec of topic.objectives) goals.push(objective(topic,spec,subjectID,sourceID,spec.concepts.map(lookup)));
  }
  const passages = added.flatMap(topicText);
  const document = [
    `# ${courseTitle} · Knowledge course notes`,
    `Original examples and explanations aligned with the College Board ${courseTitle} Course and Exam Description, Unit ${unit}.`,
    ...passages.map(c => "## " + c.section + "\n\n" + c.text),
  ].join("\n\n");
  return { courseTitle, records, goals, sourceID, passages, document };
}

// A course link is itself a directly cited passage. Uploaded links still need
// their supporting facts, and the library checks every quote against its source.
export function authoredConnection(fields: JSONObject) {
  const id = courseIDs.find(key => key === fields.courseID);
  return !!id && courses[id].topics.some(t => t.connections.some(c => c.explanation === fields.explanation));
}

export function courseEntry(goal: LearningObjective) {
  return goal.courseKey ? objectives.get(goal.courseKey) : undefined;
}

// Rebuild the precise published objective from its template and independently
// checked concept witnesses. User uploads cannot mint a course objective.
export function currentCourseGoal(goal: LearningObjective, subjectID: string, concepts: Map<string,LibraryEntity>) {
  const entry = courseEntry(goal);
  const sourceID = goal.criteria[0]?.evidence[0]?.sourceID;
  if (!entry || !sourceID || goal.conceptIDs.length !== entry.spec.concepts.length) return false;
  const { topic, spec } = entry;
  if (hash(goal) !== hash(objective(topic,spec,subjectID,sourceID,goal.conceptIDs))) return false;
  return spec.concepts.every((key,i) => {
    const record = concepts.get(goal.conceptIDs[i]!);
    const quote = topic.concepts.find(c => c.id === key)?.description;
    const evidence = record?.fields.evidence;
    return record?.kind === "concept" && !record.isRetired && !record.fields.reviewNote &&
      record.fields.explanation === quote && Array.isArray(evidence) &&
      evidence.some(e => hash(e) === hash({sourceID, segmentID:segment(topic,key), quote}));
  });
}
