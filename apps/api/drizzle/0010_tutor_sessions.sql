CREATE TABLE "knowledge"."tutor_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"objective_id" text NOT NULL,
	"objective_version" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"finished" boolean DEFAULT false NOT NULL,
	"state" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tutor_sessions_owner_subject_id" UNIQUE("user_id","subject_id","id"),
	CONSTRAINT "tutor_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "knowledge"."users"("id") ON DELETE cascade,
	CONSTRAINT "tutor_session_subject" FOREIGN KEY ("user_id","subject_id") REFERENCES "knowledge"."subjects"("user_id","id") ON DELETE cascade
);--> statement-breakpoint
CREATE TABLE "knowledge"."tutor_turns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"objective_id" text NOT NULL,
	"objective_version" text NOT NULL,
	"board_id" uuid NOT NULL,
	"action" text NOT NULL,
	"payload" jsonb NOT NULL,
	"observations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tutor_turns_session_version" UNIQUE("user_id","subject_id","session_id","version"),
	CONSTRAINT "tutor_turns_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "knowledge"."users"("id") ON DELETE cascade,
	CONSTRAINT "tutor_turn_session" FOREIGN KEY ("user_id","subject_id","session_id") REFERENCES "knowledge"."tutor_sessions"("user_id","subject_id","id") ON DELETE cascade
);--> statement-breakpoint
CREATE INDEX "tutor_sessions_subject" ON "knowledge"."tutor_sessions" USING btree ("user_id","subject_id","finished","updated_at");--> statement-breakpoint
CREATE INDEX "tutor_turns_objective" ON "knowledge"."tutor_turns" USING btree ("user_id","subject_id","objective_id","objective_version","created_at");
