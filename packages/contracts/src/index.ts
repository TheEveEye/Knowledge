/** Version 1 wire types. Dates are ISO 8601 strings; UUIDs are lowercase strings. */
export const maximumSourceBytes = 25 * 1024 * 1024;
export const maximumSourceCharacters = 300_000;
export type JSONValue = null | boolean | number | string | JSONValue[] | { [key: string]: JSONValue };
export type JSONObject = { [key: string]: JSONValue };
export const entityKinds = ["concept", "fact", "connection", "topic", "placement", "contribution"] as const;
export type EntityKind = typeof entityKinds[number];
export type Funding = "chatgpt" | "api";
export interface AISelection { funding: Funding; connectionID: string | null; model: string; reasoning: string }
export interface Evidence { sourceID: string; segmentID: string; quote: string }
export interface LibraryEntity {
  id: string; subjectID: string; kind: EntityKind; fields: JSONObject;
  protectedFields: string[]; isRetired: boolean; redirectID: string | null;
}
export interface Subject {
  id: string; name: string; version: number; revisionID: string; createdAt: string; updatedAt: string;
}
export interface Page<T> { items: T[]; nextCursor: string | null }
export interface Mutation { operationID: string; expectedVersion: number }
export interface SourcePassage { id: string; page: number | null; section: string | null; text: string }
export interface Source {
  id: string; subjectID: string; title: string; kind: "pdf" | "text" | "markdown";
  digest: string; byteCount: number; status: "uploaded" | "ready" | "failed";
  error: string | null; archived: boolean; createdAt: string;
  reviewNotes?: string[];
}
export interface RevisionSummary {
  id: string; subjectID: string; parentID: string | null; operationID: string;
  origin: string; title: string; summary: string; createdAt: string;
  undoesRevisionID: string | null;
}
export interface Revision extends RevisionSummary {
  changes: EntityChange[];
  names?: Record<string, string>;
  isUndone: boolean; undoDecision: JSONObject | null;
  undoJob: Pick<Job, "id" | "version" | "status" | "error" | "progress"> | null;
}
export interface EntityChange { before: LibraryEntity | null; after: LibraryEntity | null }
export const jobKinds = ["extract", "import", "prepareRecall", "prepareCommit", "prepareUndo", "prepareObjectives"] as const;
export type JobKind = typeof jobKinds[number];
export type JobStatus = "queued" | "running" | "paused" | "blocked" | "failed" | "completed" | "cancelled";
export interface Job {
  id: string; subjectID: string; importID: string | null; sourceID: string | null; isRecheck: boolean; kind: JobKind; status: JobStatus;
  version: number; progress: JSONObject; error: string | null; createdAt: string; updatedAt: string;
  selection: AISelection | null;
}
export interface ImportDraft {
  id: string; subjectID: string; sourceID: string; baseRevisionID: string; version: number;
  status: "processing" | "review" | "saved"; draft: JSONObject;
  selection: AISelection; createdAt: string; updatedAt: string;
}
export interface APIError { code: string; message: string; requestID?: string }
export interface Invalidation { id: string; resource: string; subjectID: string | null; version: number }
export interface Model { id: string; name: string; reasoning: string[] }
export interface AIConnection { id: string; version: number; label: string; provider: "chatgpt"; status: string; revocationPending: boolean; createdAt: string; identity?: { name: string | null; email: string | null } | null }
export interface AccountPreferences { version: number; values: JSONObject }
export interface ImportEntryChange {
  id: string; selected?: boolean | undefined; name?: string | undefined; fields?: JSONObject | undefined; acceptMerge?: boolean | undefined;
  resolutionAction?: "apply" | "undo" | "dismiss" | "restore" | undefined;
}
export interface ImportSaveRequest extends Mutation {
  choices: Record<string, "current" | "incoming">;
  expectedSubjectVersion: number | null;
  decisionID?: string | null | undefined;
  expectedSelection?: AISelection | undefined;
}
export interface ImportDraftSummary { id: string; subjectID: string; sourceID: string; version: number; status: string; updatedAt: string; sourceTitle: string; processing: boolean; jobStatus: JobStatus | null; activity: string }
export interface PendingDecision { id: string; subjectID: string; importID: string | null; state: JSONObject; version: number }
export const objectiveDimensions = ["comprehension", "explanation", "application", "analysis", "evaluation", "creation"] as const;
export type ObjectiveDimension = typeof objectiveDimensions[number];
export interface ObjectiveCriterion { id: string; meaning: string; evidence: Evidence[] }
/** Plain mathematical data. No executable expressions or client drawing commands. */
export interface GraphPlot {
  curves: { family: "polynomial" | "sin" | "cos" | "exp" | "log" | "sqrt" | "cbrt" | "absolute" | "reciprocal";
    coefficients: number[]; tangentAt: number | null }[];
  annotations: { x: number; y: number; text: string }[];
  motion: ("fixed" | "vertical" | "horizontal" | "free")[];
  extend: boolean;
}
export interface GraphExercise {
  axes: { xMin: number; xMax: number; yMin: number; yMax: number; step: number };
  plot: GraphPlot;
  construction: "whole" | "part" | "none";
  /** Private check on a reviewed opening override. Never sent to a graph renderer. */
  lineCheck?: { slope: number; intercept: number; followUp?: string | undefined } | undefined;
}
/** Authored controls only. Content has no code, URLs, answers or scoring rules. */
export type TutorActivityUI = {
  pieces: { label: string; count: number }[];
  groups: { label: string; capacity: number }[];
  layout: "cluster" | "sequence" | "list";
  links: "none" | "directed" | "undirected";
  fields: { label: string; kind: "choice" | "number" | "text"; options: string[]; min: number; max: number }[];
};
export interface ObjectiveActivity {
  prompt: string;
  criterionIndices: number[];
  kind: "prompt" | "canvas" | "connections" | "passage" | "graph" | "activity";
  ui?: TutorActivityUI | null | undefined;
  labels: string[];
  points: { x: number; y: number }[];
  graph?: GraphExercise | null | undefined;
  /** Subsequent cases stay private until Tutor introduces a fresh board. */
  cases?: { prompt: string; criterionIndex: number; points: { x: number; y: number }[]; graph: GraphExercise }[] | undefined;
}
/** A curriculum capability. No grade, memory or learner state is implied by its existence. */
export interface LearningObjective {
  id: string; version: string; title: string; dimension: ObjectiveDimension;
  teachingIntent: string; demonstrationForms: string[];
  conceptID: string; conceptIDs: string[]; materialIDs: string[];
  prerequisiteConceptIDs: string[]; criteria: ObjectiveCriterion[];
  openingActivity?: ObjectiveActivity;
}
export interface SubjectObjectives {
  subjectID: string; revisionID: string; objectives: LearningObjective[];
  pendingConceptIDs: string[]; issueConceptIDs: string[];
}
export interface RecallSession { id: string; subjectID: string; version: number; finished: boolean; state: JSONObject; updatedAt: string }
export interface RecallSessionSummary { completed: number; independent: number; supported: number; needsPractice: number; skipped: number; additionalRecalled: number }
export interface RecallSessionPresentation {
  session: RecallSession; question: JSONObject | null; summary: RecallSessionSummary; targetID?: string;
  inlineAssessment?: boolean; deferredUpcoming?: boolean; upcoming?: JSONObject[]; issue?: { code: string; message: string };
}
export interface RecallOverview {
  total: number; prepared: number; assessed: number; due: number; new: number; issues: number;
  materialUpgrade: number; materialPending: number; materialBlocked: number; contextMaterials: number; duplicateMaterials: number;
  nextDueAt: string | null; scopeName: string;
}
export interface RecallProficiency {
  units: number; assessedTargets: number; targetSlots: number; readinessSum: number;
  lastStudiedAt?: string;
}
export interface RecallTargetDisplay {
  id: string; version: number; excluded: boolean; dueAt: string | null; memory: JSONObject | null;
  assessed: boolean; isNew: boolean; due: boolean; issue: JSONValue;
}
export interface RecallMaterialDisplay {
  id: string; entityID: string; status: string; signature: string; snapshot: JSONObject;
  current: boolean; bank: JSONObject; target: RecallTargetDisplay | null;
}
export interface RecallDashboard {
  subjectID: string; due: number; total: number; unassessed: number; proficiency: Record<string, number | null>;
  proficiencyByConcept: Record<string, RecallProficiency>; proficiencyByTopic: Record<string, RecallProficiency>; overview: RecallOverview;
}
export interface DailyStudy {
  subjects: { subjectID: string; due: number; new: number; availableDue: number; availableNew: number }[];
  sessions: { id: string; subjectID: string; topicID: string | null; topicName: string | null; voice: boolean; remaining: number }[];
  nextChangeAt: string | null;
}
export interface LibraryBootstrap {
  study: DailyStudy;
  subjects: Subject[]; drafts: ImportDraftSummary[]; preferences: AccountPreferences;
  configuration: { items: AIConnection[]; selfHostedEnabled: boolean; apiEnabled: boolean; recallChatGPTSwitchV1?: boolean };
}
/** Navigation includes a draft body only for the import currently under review. */
export interface SubjectImport extends Omit<ImportDraft, "draft"> { draft: JSONObject | null }
export interface SubjectSnapshot {
  subject: Subject; entries: LibraryEntity[] | null; sources: Source[];
  drafts: SubjectImport[]; jobs: Job[]; decisions: PendingDecision[]; recall: RecallDashboard;
}
