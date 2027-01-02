/** Version 1 wire types. Dates are ISO 8601 strings; UUIDs are lowercase strings. */
export const maximumSourceBytes = 25 * 1024 * 1024;
export const maximumSourceCharacters = 300_000;
export type JSONValue = null | boolean | number | string | JSONValue[] | { [key: string]: JSONValue };
export type JSONObject = { [key: string]: JSONValue };
export const courseIDs = ["ap-psychology", "ap-physics-2"] as const;
export type CourseID = typeof courseIDs[number];
export const entityKinds = ["concept", "fact", "connection", "topic", "placement", "contribution"] as const;
// Material records share the revision manifest. Legacy entry clients only
// see the original kinds. Item reads always go through the visibility filter.
export type EntityKind = typeof entityKinds[number] | "material";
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
export interface PhotoPage {
  name: string; byteCount: number; digest: string; mediaType: "image/jpeg" | "image/png" | "image/heic";
}
export const sourceRoles = ["heading", "body", "equation", "step", "figure", "table", "row", "instruction",
  "question", "given", "blank", "response", "solution", "annotation", "deleted"] as const;
export interface SourceReading {
  method: "text" | "layout" | "vision";
  role: typeof sourceRoles[number];
  parentID: string | null;
  /** [left, top, right, bottom] in thousandths of the displayed page. Visual estimates are approximate. */
  region?: number[];
  marks?: string;
  /** Machine description of visible geometry, never a transcription or quotation. */
  diagram?: string;
  uncertainty?: string;
  cells?: string[];
  links?: { label: string; targetID: string }[];
  turn?: number;
}
export interface SourcePassage { id: string; page: number | null; section: string | null; text: string; reading?: SourceReading }
export const materialRoles = ["reading", "account", "reference", "table", "figure", "example", "question", "assignment",
  "context", "hint", "solution", "rubric", "work", "commentary", "original", "notice"] as const;
export type MaterialRole = typeof materialRoles[number];
export const materialRelations = ["topic", "illustrates", "supports", "disputes", "requires", "assesses", "related", "compares", "uses", "continues", "possibleMatch"] as const;
export interface MaterialLink {
  relation: typeof materialRelations[number]; targetID: string; targetVersion?: string;
  /** Source lines required by this link. Follow the lines when their reading is split. */
  segmentIDs?: string[];
  /** Shared givens only. Never include the rest of the exercise or follow its links. */
  onlySegments?: true;
  origin: "source" | "inferred" | "learner";
}
/** Exact independent reading the learner used to amend a different file. */
export interface CorrectionSource { id: string; version: string; sourceID: string; segmentID: string }
export interface MaterialPart {
  concern?: string;
  /** Short, verbatim topic or method from this line for the Tutor opening. */
  focus?: string;
  label?: boolean;
  labelOption?: boolean;
  addition?: "generated" | "authored";
  contextTitle?: string; contextAuthor?: string;
  sourceID: string; segmentID: string; role: MaterialRole; visibility: "open" | "hint" | "answer" | "private";
  text: string; page: number | null; reading?: SourceReading; correction?: string; context?: boolean;
  correctionFrom?: CorrectionSource;
}
export interface MaterialDraft {
  structure: 2 | 3;
  /** Opening fragment withheld because the preceding page is outside this reading. */
  startsMidSection?: true;
  missingContext?: boolean;
  priorVersion?: string;
  id: string; title: string; role: MaterialRole; author: string | null; order: number;
  selected: boolean; issue: string | null; parts: MaterialPart[]; links: MaterialLink[];
  protectedFields: string[]; collection: string | null;
}
export interface MaterialSummary {
  /** A missing premise can be replaced or rejected. A broken existing link must be repaired. */
  contextStatus?: "missing" | "unavailable";
  /** Reason this complete reading is available only in Study. */
  lessonNotice?: string;
  /** Source updates are learner choices. Inverse links are for navigation only. */
  canSupportCorrection?: true;
  canReceiveCorrection?: true;
  updates?: string[];
  hasCorrectionSource?: true;
  /** Search response only. Some of the requested words were absent. */
  partialMatch?: boolean;
  /** Search response only. Text around a hit in an open, previewable local passage. */
  match?: { segmentID: string; excerpt: string; term: string; corrected?: true };
  /** True only when the reviewed reading can start a source-led lesson. */
  lesson?: boolean;
  /** Locations in this edition's public reading. Never unfiltered source text or pixels. */
  reference?: { kind: "figure" | "accounts" | "table" | "original" | "reading" | "update" | "setup";
    parts: Pick<MaterialPart, "sourceID" | "segmentID">[] };
  pages?: number[];
  preview?: string;
  editable: boolean;
  id: string; version: string; title: string; role: MaterialRole; author: string | null;
  sourceIDs: string[]; collection: string | null; order: number; issue: string | null;
  links: MaterialLink[]; origin: "source" | "learner" | "generated" | "authored";
  objectives: { id: string; version: string; title: string }[];
  task: { id: string; version: string } | null; canDiscuss: boolean;
}
export interface MaterialChoice { id: string; version: string; taskVersion?: string | undefined; segmentID?: string | undefined }
export interface MaterialScope {
  items: MaterialChoice[]; sourceIDs: string[]; topicID?: string | undefined; conceptID?: string | undefined;
  intent: "study" | "tutor" | "practice";
}
export interface MaterialDelivery {
  item: MaterialSummary; parts: MaterialPart[]; help: ("hint" | "answer")[];
}
/** Inclusive, one-based PDF page numbers. Omit for a complete reading. */
export type ReadingPages = { first: number; last: number; total: number };
export interface Source {
  id: string; subjectID: string; title: string; kind: "pdf" | "text" | "markdown" | "images";
  photos?: PhotoPage[];
  readingPages?: ReadingPages;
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
export interface ImportDraftSummary {
  id: string; subjectID: string; sourceID: string; version: number; status: string; updatedAt: string; sourceTitle: string;
  readingPages?: ReadingPages;
  processing: boolean; jobStatus: JobStatus | null; jobID: string | null; progress: JSONObject;
}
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
export type StudyAxis = { label: string; min: number; max: number };
export type StudyFigure =
  | { kind: "graph"; x: StudyAxis; y: StudyAxis; style: "function"; curves: GraphPlot["curves"];
      interaction: "trace" | "tangent" | "area" | "construct" | "coefficient" | "plot"; coefficient: number | null;
      points: { x: number; y: number; label: string }[] }
  | { kind: "graph"; x: StudyAxis; y: StudyAxis; style: "points" | "line" | "bars"; points: { x: number; y: number; label: string }[] }
  | { kind: "table"; columns: string[]; rows: string[][] }
  | { kind: "model"; groups: { label: string; tokens: string[]; count: number }[] };
export type StudyField = { label: string } & (
  | { kind: "choice"; options: string[] }
  | { kind: "select" }
  | { kind: "number"; unit: string }
  | { kind: "count"; max: number; tokens: string[] }
  | { kind: "scale"; unit: string; min: number; max: number; step: number }
  | { kind: "text" }
  | { kind: "order"; items: string[] }
  | { kind: "passage"; passage: string; excerpts: { label: string; quote: string }[] }
  | { kind: "point"; xStep: number; yStep: number }
);
export type StudyWorkspace = { scenario: string | null; prompt: string; figure: StudyFigure | null; fields: StudyField[] };
/** Authored controls only. Content has no code, URLs, answers or scoring rules. */
export type TutorActivityUI = {
  workspace?: StudyWorkspace;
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
export type ReadingKind = "question" | "example" | "data" | "accounts" | "application" | "passage" | "check";
/** A curriculum capability. No grade, memory or learner state is implied by its existence. */
export interface LearningObjective {
  /** Identifies an authored curriculum objective on a prepared subject. */
  courseKey?: string;
  /** A direct reading is an ungraded focus. Its UUID identifies the reading, not a curriculum concept. */
  reading?: Pick<MaterialChoice, "id" | "version"> & {
    kind: ReadingKind;
    /** Scope of the actual lesson excerpt. Pages are local to a single file. */
    count: number; files: number; pages: number[];
    excerpt?: true;
    /** The complete, short primary passage can appear beside the first question. */
    showPassage?: true;
    /** One complete reading explicitly reviewed and added during this discussion. */
    additional?: Pick<MaterialChoice, "id" | "version">;
  };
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
/** A resource is replaceable without revising the capability or awarding progress. */
export interface StudyTask {
  id: string; version: string; role: "opening" | "application" | "evaluation";
  prompt: string; criterionIDs: string[]; representations: string[];
  change?: string;
}
/** Optional study help for one observable criterion. Case solutions stay private. */
export interface CriterionGuide {
  criterionID: string;
  explanation: string; contrast: string; connection: string; insufficient: string;
}
export interface StudyResource {
  id: string; version: string; origin: "generated" | "authored";
  conceptID: string; objectiveID: string; objectiveVersion: string;
  explanation: string; workedSteps: string[]; alternatives: string; insufficient: string;
  connection: string; contrast: string; tasks: StudyTask[];
  guides?: CriterionGuide[];
  table?: { title: string; headings: string[]; rows: string[][] };
  prerequisiteObjectiveIDs?: string[];
  backgroundClaimIDs?: string[];
  relatedConceptIDs?: string[];
  /** Only a separately authored decision can specify course obligations. */
  requirement?: { scope: "required" | "optional"; method: string | null; rationale: string; authorID: string };
}
export interface SubjectStudy {
  revisionID: string;
  resources: (StudyResource & Pick<LearningObjective, "title" | "criteria" | "demonstrationForms">)[];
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
  configuration: { items: AIConnection[]; selfHostedEnabled: boolean; apiEnabled: boolean; recallChatGPTSwitchV1?: boolean; photoImportV1?: boolean; studyResourcesV1?: boolean; practiceV1?: boolean; functionGraphsV1?: boolean; materialsV1?: boolean };
}
/** Navigation includes a draft body only for the import currently under review. */
export interface SubjectImport extends Omit<ImportDraft, "draft"> { draft: JSONObject | null }
export interface SubjectSnapshot {
  materials?: MaterialSummary[];
  subject: Subject; entries: LibraryEntity[] | null; sources: Source[];
  drafts: SubjectImport[]; jobs: Job[]; decisions: PendingDecision[]; recall: RecallDashboard;
}
