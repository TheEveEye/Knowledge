ALTER TABLE "knowledge"."tutor_turns" ADD CONSTRAINT "tutor_turns_owned_version_id" UNIQUE("user_id","subject_id","session_id","version","id");
--> statement-breakpoint
CREATE TABLE "knowledge"."tutor_live_reviews" (
	"turn_id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"status" text NOT NULL,
	"input" jsonb NOT NULL,
	"result" jsonb,
	"lease_id" uuid,
	"lease_expires_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tutor_live_reviews_session_version" UNIQUE("user_id","subject_id","session_id","version"),
	CONSTRAINT "tutor_live_reviews_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "knowledge"."users"("id") ON DELETE cascade,
	CONSTRAINT "tutor_live_reviews_turn" FOREIGN KEY ("user_id","subject_id","session_id","version","turn_id") REFERENCES "knowledge"."tutor_turns"("user_id","subject_id","session_id","version","id") ON DELETE cascade,
	CONSTRAINT "tutor_live_reviews_status" CHECK ("status" IN ('queued','running','complete','unresolved','replaced','withdrawn','ignored'))
);
--> statement-breakpoint
CREATE INDEX "tutor_live_reviews_claim" ON "knowledge"."tutor_live_reviews" USING btree ("status","created_at");
