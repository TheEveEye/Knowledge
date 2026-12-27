CREATE TABLE "knowledge"."practice_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	"objective_id" text NOT NULL,
	"objective_version" text NOT NULL,
	"proof" text NOT NULL,
	"title" text NOT NULL,
	"task_key" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"status" text NOT NULL,
	"meaningful" boolean DEFAULT false NOT NULL,
	"state" jsonb NOT NULL,
	"solution" jsonb NOT NULL,
	"evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "practice_distinct_task" UNIQUE("user_id","subject_id","proof","task_key")
);
--> statement-breakpoint
ALTER TABLE "knowledge"."practice_sessions" ADD CONSTRAINT "practice_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "knowledge"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."practice_sessions" ADD CONSTRAINT "practice_session_subject" FOREIGN KEY ("user_id","subject_id") REFERENCES "knowledge"."subjects"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "practice_recent" ON "knowledge"."practice_sessions" USING btree ("user_id","status","updated_at");--> statement-breakpoint
CREATE INDEX "practice_goal" ON "knowledge"."practice_sessions" USING btree ("user_id","subject_id","objective_id","objective_version","updated_at");
