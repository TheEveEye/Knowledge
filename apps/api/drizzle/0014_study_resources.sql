CREATE TABLE "knowledge"."study_resources" (
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"id" text NOT NULL,
	"version" text NOT NULL,
	"proof" text NOT NULL,
	"resource" jsonb NOT NULL,
	"solutions" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "study_resource_version" PRIMARY KEY("user_id","subject_id","id","version")
);
--> statement-breakpoint
ALTER TABLE "knowledge"."study_resources" ADD CONSTRAINT "study_resources_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "knowledge"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."study_resources" ADD CONSTRAINT "study_resource_concept" FOREIGN KEY ("user_id","subject_id","concept_id") REFERENCES "knowledge"."library_entities"("user_id","subject_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."study_resources" ADD CONSTRAINT "study_resource_revision" FOREIGN KEY ("user_id","subject_id","revision_id") REFERENCES "knowledge"."subject_revisions"("user_id","subject_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "study_resource_lookup" ON "knowledge"."study_resources" USING btree ("user_id","subject_id","concept_id","proof");
