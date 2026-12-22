DROP INDEX "network_usage_key";--> statement-breakpoint
ALTER TABLE "network_usage" ADD COLUMN "sheet_id" uuid DEFAULT '00000000-0000-0000-0000-000000000000' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "network_usage_key" ON "network_usage" USING btree ("bucket","method","route","page","actor","sheet_id");