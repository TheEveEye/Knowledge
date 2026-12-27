ALTER TABLE "knowledge"."source_passages" ADD COLUMN "reading" jsonb;
--> statement-breakpoint
ALTER TABLE "knowledge"."sources" ADD COLUMN "photos" jsonb,
    DROP CONSTRAINT "source_kind",
    ADD CONSTRAINT "source_kind" CHECK ("kind" IN ('pdf','text','markdown','images'));
