CREATE TABLE "vendor_workbook_excel_passwords" (
	"vendor_workbook_id" uuid PRIMARY KEY NOT NULL,
	"password" text NOT NULL,
	"set_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "vendor_workbook_excel_passwords" ADD CONSTRAINT "vendor_workbook_excel_passwords_vendor_workbook_id_vendor_workbooks_id_fk" FOREIGN KEY ("vendor_workbook_id") REFERENCES "public"."vendor_workbooks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_workbook_excel_passwords" ADD CONSTRAINT "vendor_workbook_excel_passwords_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;