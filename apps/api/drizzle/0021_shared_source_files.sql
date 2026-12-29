ALTER TABLE "knowledge"."sources" DROP CONSTRAINT "sources_storage_key_unique";--> statement-breakpoint
CREATE INDEX "sources_storage_key" ON "knowledge"."sources" USING btree ("storage_key");