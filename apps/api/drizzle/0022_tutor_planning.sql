CREATE TABLE "knowledge"."tutor_plans" (
	"session_id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"result" jsonb
);
--> statement-breakpoint
ALTER TABLE "knowledge"."tutor_plans" ADD CONSTRAINT "tutor_plan_owner" FOREIGN KEY ("user_id","subject_id","session_id") REFERENCES "knowledge"."tutor_sessions"("user_id","subject_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tutor_plan_subject" ON "knowledge"."tutor_plans" USING btree ("user_id","subject_id","created_at");--> statement-breakpoint
CREATE INDEX "tutor_plan_jobs" ON "knowledge"."tutor_plans" USING btree ("status","available_at");