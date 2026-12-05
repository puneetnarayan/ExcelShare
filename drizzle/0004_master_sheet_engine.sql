ALTER TABLE "master_cells" ADD COLUMN "settings" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "master_columns" ADD COLUMN "visible_to_vendors" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "master_rows" ADD COLUMN "height" integer;--> statement-breakpoint
ALTER TABLE "master_rows" ADD COLUMN "vendor_editable" boolean;--> statement-breakpoint
ALTER TABLE "master_rows" ADD COLUMN "is_required" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "master_rows" ADD COLUMN "allow_vendor_delete" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "master_rows" ADD COLUMN "is_locked" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "master_sheets" ADD COLUMN "config" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "master_sheets" ADD COLUMN "revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "master_rows" ADD CONSTRAINT "master_rows_height_chk" CHECK ("master_rows"."height" is null or "master_rows"."height" between 10 and 1000);