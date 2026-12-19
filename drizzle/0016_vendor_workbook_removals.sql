CREATE TABLE "vendor_workbook_removals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_workbook_id" uuid NOT NULL,
	"master_sheet_id" uuid NOT NULL,
	"column_id" uuid,
	"row_id" uuid,
	"removed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "vendor_workbook_removals" ADD CONSTRAINT "vendor_workbook_removals_vendor_workbook_id_vendor_workbooks_id_fk" FOREIGN KEY ("vendor_workbook_id") REFERENCES "public"."vendor_workbooks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_workbook_removals" ADD CONSTRAINT "vendor_workbook_removals_master_sheet_id_master_sheets_id_fk" FOREIGN KEY ("master_sheet_id") REFERENCES "public"."master_sheets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_workbook_removals" ADD CONSTRAINT "vendor_workbook_removals_column_id_master_columns_id_fk" FOREIGN KEY ("column_id") REFERENCES "public"."master_columns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_workbook_removals" ADD CONSTRAINT "vendor_workbook_removals_row_id_master_rows_id_fk" FOREIGN KEY ("row_id") REFERENCES "public"."master_rows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_workbook_removals" ADD CONSTRAINT "vendor_workbook_removals_removed_by_users_id_fk" FOREIGN KEY ("removed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "vendor_workbook_removals_wb_idx" ON "vendor_workbook_removals" USING btree ("vendor_workbook_id","master_sheet_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_workbook_removals_col_uq" ON "vendor_workbook_removals" USING btree ("vendor_workbook_id","column_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_workbook_removals_row_uq" ON "vendor_workbook_removals" USING btree ("vendor_workbook_id","row_id");