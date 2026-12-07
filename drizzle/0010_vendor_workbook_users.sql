CREATE TABLE "vendor_workbook_users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_workbook_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"assigned_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendor_workbook_users_uq" UNIQUE("vendor_workbook_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "vendor_workbook_users" ADD CONSTRAINT "vendor_workbook_users_vendor_workbook_id_vendor_workbooks_id_fk" FOREIGN KEY ("vendor_workbook_id") REFERENCES "public"."vendor_workbooks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_workbook_users" ADD CONSTRAINT "vendor_workbook_users_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_workbook_users" ADD CONSTRAINT "vendor_workbook_users_assigned_by_users_id_fk" FOREIGN KEY ("assigned_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "vendor_workbook_users_user_idx" ON "vendor_workbook_users" USING btree ("user_id");