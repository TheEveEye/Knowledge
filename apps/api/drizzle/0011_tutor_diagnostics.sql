ALTER TABLE "knowledge"."tutor_sessions" ADD COLUMN "diagnostic_capture_id" uuid;
--> statement-breakpoint
ALTER TABLE "knowledge"."tutor_sessions" ADD COLUMN "diagnostic_until" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE "knowledge"."tutor_diagnostic_batches" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"capture_id" uuid NOT NULL,
	"sealed" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "tutor_diagnostic_batches_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "knowledge"."users"("id") ON DELETE cascade,
	CONSTRAINT "tutor_diagnostic_session" FOREIGN KEY ("user_id","subject_id","session_id") REFERENCES "knowledge"."tutor_sessions"("user_id","subject_id","id") ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX "tutor_diagnostic_owner" ON "knowledge"."tutor_diagnostic_batches" USING btree ("user_id","subject_id","session_id","created_at");
--> statement-breakpoint
CREATE INDEX "tutor_diagnostic_expiry" ON "knowledge"."tutor_diagnostic_batches" USING btree ("expires_at");
