CREATE TABLE "workbook_transfers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"master_workbook_id" uuid,
	"vendor_workbook_id" uuid,
	"sheet_id" uuid NOT NULL,
	"bytes" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "workbook_transfers_master_idx" ON "workbook_transfers" USING btree ("master_workbook_id","created_at");--> statement-breakpoint
CREATE INDEX "workbook_transfers_vendor_idx" ON "workbook_transfers" USING btree ("vendor_workbook_id","created_at");