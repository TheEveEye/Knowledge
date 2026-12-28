CREATE TABLE "knowledge"."material_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"state" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "knowledge"."library_entities" DROP CONSTRAINT "entity_kind";--> statement-breakpoint
ALTER TABLE "knowledge"."material_sessions" ADD CONSTRAINT "material_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "knowledge"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."material_sessions" ADD CONSTRAINT "material_sessions_user_id_subject_id_subjects_user_id_id_fk" FOREIGN KEY ("user_id","subject_id") REFERENCES "knowledge"."subjects"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "material_sessions_owner" ON "knowledge"."material_sessions" USING btree ("user_id","subject_id","updated_at");--> statement-breakpoint
ALTER TABLE "knowledge"."library_entities" ADD CONSTRAINT "entity_kind" CHECK ("knowledge"."library_entities"."kind" IN ('concept','fact','connection','topic','placement','contribution','material'));
