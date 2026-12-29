import { sql } from "drizzle-orm";
import type { LearningObjective } from "@knowledge/contracts";
import { DomainError } from "./core.js";
import type { readingResolver, SourcePin } from "./lesson-sources.js";
import { previewText } from "./material-reading.js";
import { entities, tutorSessions as l } from "./schema.js";
import { checkedReadingPin } from "./source-lesson.js";
import type { TutorSettings } from "./tutor-lesson.js";

// Keep the guide title for the learner's history. A course title can be
// user-edited, so it must not become an instruction in a teaching prompt.
const reference = sql<TutorSettings["reading"] | null>`${l.state}#>'{settings,reading}'`;
export const recentReadingFields = {
  reading: reference,
  readingGoal: sql<LearningObjective | null>`case when ${reference} is not null then ${l.state}->'objective' end`,
  readingPin: sql<SourcePin | null>`case when ${reference} is not null then ${l.state}->'sourcePin' end`,
  readingTitle: sql<string | null>`case when ${reference} is not null then (
    select m.record#>>'{fields,title}' from ${entities} m
      where m.user_id = ${l.userId} and m.subject_id = ${l.subjectId}
        and m.id = (${l.state}#>>'{settings,reading,id}')::uuid and m.kind = 'material'
        and m.record->>'isRetired' = 'false' and m.record#>>'{fields,selected}' = 'true'
  ) end`,
};

type Summary = {
  reading: TutorSettings["reading"] | null;
  readingGoal: LearningObjective | null;
  readingPin: SourcePin | null;
  readingTitle: string | null;
  objectiveID: string;
  objectiveVersion: string;
};

// Use the very same edition and companion checks for Home, Sessions
// and Tutor. The caller shares one lazy catalog per subject and snapshot.
export async function visibleReadingTitle(resolve: ReturnType<typeof readingResolver>, revision: string,
  { reading, readingGoal: goal, readingPin, readingTitle, objectiveID, objectiveVersion }: Summary) {
  if (!reading || !goal || goal.id !== objectiveID || goal.version !== objectiveVersion) return;
  try {
    await checkedReadingPin(resolve, revision, reading, goal, readingPin);
    return previewText(readingTitle ?? "") || goal.title;
  } catch (error) {
    if (!(error instanceof DomainError) || error.code !== "TUTOR_STALE") throw error;
  }
}
