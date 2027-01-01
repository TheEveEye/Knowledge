CREATE TABLE "knowledge"."tutor_lesson_profiles" (
	"session_id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"review_id" uuid,
	"members" jsonb NOT NULL,
	"observations" text,
	"result" jsonb,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "knowledge"."tutor_lesson_profiles" ADD CONSTRAINT "tutor_profile_owner" FOREIGN KEY ("user_id","subject_id","session_id") REFERENCES "knowledge"."tutor_sessions"("user_id","subject_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tutor_profile_subject" ON "knowledge"."tutor_lesson_profiles" USING btree ("user_id","subject_id","created_at");--> statement-breakpoint
CREATE INDEX "tutor_profile_jobs" ON "knowledge"."tutor_lesson_profiles" USING btree ("status","available_at");