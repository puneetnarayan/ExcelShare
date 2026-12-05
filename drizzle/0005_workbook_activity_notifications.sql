CREATE TABLE "notification_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dedupe_key" text NOT NULL,
	"type" text NOT NULL,
	"vendor_workbook_id" uuid,
	"visit_id" uuid,
	"subject" text NOT NULL,
	"html" text NOT NULL,
	"text" text NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"provider_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_log_dedupe_key_unique" UNIQUE("dedupe_key"),
	CONSTRAINT "notification_log_status_chk" CHECK ("notification_log"."status" in ('PENDING','SENT','FAILED','SKIPPED'))
);
--> statement-breakpoint
CREATE TABLE "workbook_reminder_settings" (
	"vendor_workbook_id" uuid PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"days" integer NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workbook_reminder_days_chk" CHECK ("workbook_reminder_settings"."days" between 1 and 365)
);
--> statement-breakpoint
CREATE TABLE "workbook_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"visit_id" uuid NOT NULL,
	"vendor_workbook_id" uuid NOT NULL,
	"client_id" text NOT NULL,
	"user_id" uuid,
	"started_at" timestamp with time zone NOT NULL,
	"last_heartbeat_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "workbook_sessions_tab_uq" UNIQUE("vendor_workbook_id","client_id")
);
--> statement-breakpoint
CREATE TABLE "workbook_visits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_workbook_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"opened_by" uuid,
	"opened_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"counted_until" timestamp with time zone NOT NULL,
	"active_ms" bigint DEFAULT 0 NOT NULL,
	"closed_at" timestamp with time zone,
	"close_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workbook_visits_reason_chk" CHECK ("workbook_visits"."close_reason" is null or "workbook_visits"."close_reason" in ('CLOSED','TIMEOUT')),
	CONSTRAINT "workbook_visits_active_chk" CHECK ("workbook_visits"."active_ms" >= 0)
);
--> statement-breakpoint
ALTER TABLE "notification_log" ADD CONSTRAINT "notification_log_vendor_workbook_id_vendor_workbooks_id_fk" FOREIGN KEY ("vendor_workbook_id") REFERENCES "public"."vendor_workbooks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_log" ADD CONSTRAINT "notification_log_visit_id_workbook_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."workbook_visits"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_reminder_settings" ADD CONSTRAINT "workbook_reminder_settings_vendor_workbook_id_vendor_workbooks_id_fk" FOREIGN KEY ("vendor_workbook_id") REFERENCES "public"."vendor_workbooks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_reminder_settings" ADD CONSTRAINT "workbook_reminder_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_sessions" ADD CONSTRAINT "workbook_sessions_visit_id_workbook_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."workbook_visits"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_sessions" ADD CONSTRAINT "workbook_sessions_vendor_workbook_id_vendor_workbooks_id_fk" FOREIGN KEY ("vendor_workbook_id") REFERENCES "public"."vendor_workbooks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_sessions" ADD CONSTRAINT "workbook_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_visits" ADD CONSTRAINT "workbook_visits_vendor_workbook_id_vendor_workbooks_id_fk" FOREIGN KEY ("vendor_workbook_id") REFERENCES "public"."vendor_workbooks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_visits" ADD CONSTRAINT "workbook_visits_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workbook_visits" ADD CONSTRAINT "workbook_visits_opened_by_users_id_fk" FOREIGN KEY ("opened_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notification_log_workbook_idx" ON "notification_log" USING btree ("vendor_workbook_id","created_at");--> statement-breakpoint
CREATE INDEX "notification_log_status_idx" ON "notification_log" USING btree ("status");--> statement-breakpoint
CREATE INDEX "workbook_sessions_visit_idx" ON "workbook_sessions" USING btree ("visit_id");--> statement-breakpoint
CREATE INDEX "workbook_visits_workbook_idx" ON "workbook_visits" USING btree ("vendor_workbook_id","opened_at");--> statement-breakpoint
CREATE INDEX "workbook_visits_open_idx" ON "workbook_visits" USING btree ("closed_at");