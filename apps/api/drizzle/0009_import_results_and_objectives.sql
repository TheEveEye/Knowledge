CREATE TABLE "knowledge"."import_batch_results" (
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"import_id" uuid NOT NULL,
	"batch_index" integer NOT NULL,
	"signature" text NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "import_batch_results_pk" PRIMARY KEY("user_id","subject_id","import_id","batch_index"),
	CONSTRAINT "batch_result_index" CHECK ("batch_index" >= 0),
	CONSTRAINT "import_batch_results_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "knowledge"."users"("id") ON DELETE cascade,
	CONSTRAINT "batch_result_import" FOREIGN KEY ("user_id","subject_id","import_id") REFERENCES "knowledge"."imports"("user_id","subject_id","id") ON DELETE cascade
);--> statement-breakpoint
CREATE TABLE "knowledge"."objective_groups" (
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	"signature" text NOT NULL,
	"status" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "objective_groups_user_id_subject_id_concept_id_pk" PRIMARY KEY("user_id","subject_id","concept_id"),
	CONSTRAINT "objective_group_status" CHECK ("status" IN ('ready','needsReview','stale','empty')),
	CONSTRAINT "objective_groups_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "knowledge"."users"("id") ON DELETE cascade,
	CONSTRAINT "objective_group_concept" FOREIGN KEY ("user_id","subject_id","concept_id") REFERENCES "knowledge"."library_entities"("user_id","subject_id","id") ON DELETE cascade
);--> statement-breakpoint
ALTER TABLE "knowledge"."processing_jobs" DROP CONSTRAINT "job_kind",
	ADD CONSTRAINT "job_kind" CHECK ("kind" IN ('extract','import','prepareRecall','prepareCommit','prepareUndo','prepareObjectives'));
