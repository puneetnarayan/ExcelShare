CREATE TABLE "master_sheet_images" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"master_sheet_id" uuid NOT NULL,
	"image_id" uuid NOT NULL,
	"column_id" uuid,
	"row_id" uuid,
	"column_index" integer NOT NULL,
	"row_index" integer NOT NULL,
	"col_offset" integer DEFAULT 0 NOT NULL,
	"row_offset" integer DEFAULT 0 NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sheet_images" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sha256" text NOT NULL,
	"mime" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"bytes" integer NOT NULL,
	"data" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "master_sheet_images" ADD CONSTRAINT "master_sheet_images_master_sheet_id_master_sheets_id_fk" FOREIGN KEY ("master_sheet_id") REFERENCES "public"."master_sheets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "master_sheet_images" ADD CONSTRAINT "master_sheet_images_image_id_sheet_images_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."sheet_images"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "master_sheet_images" ADD CONSTRAINT "master_sheet_images_column_id_master_columns_id_fk" FOREIGN KEY ("column_id") REFERENCES "public"."master_columns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "master_sheet_images" ADD CONSTRAINT "master_sheet_images_row_id_master_rows_id_fk" FOREIGN KEY ("row_id") REFERENCES "public"."master_rows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "master_sheet_images_sheet_idx" ON "master_sheet_images" USING btree ("master_sheet_id");--> statement-breakpoint
CREATE INDEX "master_sheet_images_image_idx" ON "master_sheet_images" USING btree ("image_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sheet_images_sha256_uq" ON "sheet_images" USING btree ("sha256");