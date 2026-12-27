CREATE TABLE "knowledge"."tutor_recording_calls" (
	"recording_id" uuid NOT NULL,
	"stream_id" uuid NOT NULL,
	"ordinal" integer NOT NULL,
	"issue" text,
	"markers" text,
	"chunks" integer DEFAULT 0 NOT NULL,
	"input_bytes" integer DEFAULT 0 NOT NULL,
	"output_bytes" integer DEFAULT 0 NOT NULL,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "tutor_recording_calls_recording_id_stream_id_pk" PRIMARY KEY("recording_id","stream_id"),
	CONSTRAINT "tutor_recording_call_order" UNIQUE("recording_id","ordinal")
);
--> statement-breakpoint
CREATE TABLE "knowledge"."tutor_recording_parts" (
	"recording_id" uuid NOT NULL,
	"stream_id" uuid NOT NULL,
	"part" integer NOT NULL,
	"start_ms" integer NOT NULL,
	"end_ms" integer NOT NULL,
	"sealed" text NOT NULL,
	CONSTRAINT "tutor_recording_parts_recording_id_stream_id_part_pk" PRIMARY KEY("recording_id","stream_id","part")
);
--> statement-breakpoint
CREATE TABLE "knowledge"."tutor_recordings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"latest_id" uuid NOT NULL,
	"status" text DEFAULT 'collecting' NOT NULL,
	"issue" text,
	"revision" integer DEFAULT 1 NOT NULL,
	"lease_id" uuid,
	"lease_until" timestamp with time zone,
	"frozen" text,
	"runs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "tutor_recording_root" UNIQUE("user_id","subject_id","session_id"),
	CONSTRAINT "tutor_recording_status" CHECK ("knowledge"."tutor_recordings"."status" IN ('collecting','queued','preparing','assessing','complete','failed','incomplete','oversize'))
);
--> statement-breakpoint
ALTER TABLE "knowledge"."tutor_recording_calls" ADD CONSTRAINT "tutor_recording_calls_recording_id_tutor_recordings_id_fk" FOREIGN KEY ("recording_id") REFERENCES "knowledge"."tutor_recordings"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "knowledge"."tutor_recording_parts" ADD CONSTRAINT "tutor_recording_call" FOREIGN KEY ("recording_id","stream_id") REFERENCES "knowledge"."tutor_recording_calls"("recording_id","stream_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "knowledge"."tutor_recordings" ADD CONSTRAINT "tutor_recordings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "knowledge"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "knowledge"."tutor_recordings" ADD CONSTRAINT "tutor_recording_root_session" FOREIGN KEY ("user_id","subject_id","session_id") REFERENCES "knowledge"."tutor_sessions"("user_id","subject_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "knowledge"."tutor_recordings" ADD CONSTRAINT "tutor_recording_current_session" FOREIGN KEY ("user_id","subject_id","latest_id") REFERENCES "knowledge"."tutor_sessions"("user_id","subject_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "tutor_recording_expiry" ON "knowledge"."tutor_recordings" USING btree ("expires_at");
--> statement-breakpoint
CREATE INDEX "tutor_recording_work" ON "knowledge"."tutor_recordings" USING btree ("status","updated_at");
