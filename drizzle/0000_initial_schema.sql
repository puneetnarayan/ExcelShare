CREATE TYPE "public"."assignment_status" AS ENUM('ACTIVE', 'REVOKED');--> statement-breakpoint
CREATE TYPE "public"."change_scope" AS ENUM('MASTER', 'VENDOR');--> statement-breakpoint
CREATE TYPE "public"."change_source" AS ENUM('UI', 'IMPORT', 'SYNC', 'API', 'SYSTEM');--> statement-breakpoint
CREATE TYPE "public"."column_data_type" AS ENUM('TEXT', 'NUMBER', 'DATE', 'BOOLEAN', 'SELECT');--> statement-breakpoint
CREATE TYPE "public"."column_owner" AS ENUM('MASTER', 'VENDOR');--> statement-breakpoint
CREATE TYPE "public"."record_status" AS ENUM('ACTIVE', 'ARCHIVED');--> statement-breakpoint
CREATE TYPE "public"."submission_status" AS ENUM('SUBMITTED', 'REOPENED', 'ACCEPTED', 'REJECTED');--> statement-breakpoint
CREATE TYPE "public"."sync_job_status" AS ENUM('PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('ADMIN', 'VENDOR_ADMIN', 'VENDOR_MEMBER');--> statement-breakpoint
CREATE TYPE "public"."vendor_status" AS ENUM('ACTIVE', 'SUSPENDED', 'ARCHIVED');--> statement-breakpoint
CREATE TYPE "public"."vendor_workbook_status" AS ENUM('NOT_STARTED', 'IN_PROGRESS', 'SUBMITTED', 'REOPENED', 'ACCEPTED');--> statement-breakpoint
CREATE TYPE "public"."workbook_status" AS ENUM('DRAFT', 'PUBLISHED', 'ARCHIVED');--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"absolute_expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"ip_address" text,
	"user_agent" text
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"display_name" text NOT NULL,
	"role" "user_role" NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"failed_login_count" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_failed_login_count_chk" CHECK ("users"."failed_login_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "vendor_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vendors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"legal_name" text,
	"contact_email" text,
	"phone" text,
	"notes" text,
	"status" "vendor_status" DEFAULT 'ACTIVE' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "vendors_code_chk" CHECK ("vendors"."code" ~ '^[A-Za-z0-9_]{2,32}$')
);
--> statement-breakpoint
CREATE TABLE "departments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"status" "record_status" DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "procurement_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"department_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"status" "record_status" DEFAULT 'ACTIVE' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "master_cells" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sheet_id" uuid NOT NULL,
	"row_id" uuid NOT NULL,
	"column_id" uuid NOT NULL,
	"value" jsonb,
	"formula" text,
	"style" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "master_columns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sheet_id" uuid NOT NULL,
	"header" text NOT NULL,
	"position" integer NOT NULL,
	"data_type" "column_data_type" DEFAULT 'TEXT' NOT NULL,
	"owner" "column_owner" DEFAULT 'MASTER' NOT NULL,
	"is_required" boolean DEFAULT false NOT NULL,
	"width" integer DEFAULT 160 NOT NULL,
	"options" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"introduced_version" integer NOT NULL,
	"archived_version" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "master_columns_id_sheet_uq" UNIQUE("id","sheet_id"),
	CONSTRAINT "master_columns_width_chk" CHECK ("master_columns"."width" between 24 and 2000),
	CONSTRAINT "master_columns_archive_chk" CHECK (("master_columns"."archived_at" is null) = ("master_columns"."archived_version" is null))
);
--> statement-breakpoint
CREATE TABLE "master_rows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sheet_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"introduced_version" integer NOT NULL,
	"archived_version" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "master_rows_id_sheet_uq" UNIQUE("id","sheet_id"),
	CONSTRAINT "master_rows_archive_chk" CHECK (("master_rows"."archived_at" is null) = ("master_rows"."archived_version" is null))
);
--> statement-breakpoint
CREATE TABLE "master_sheets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"master_workbook_id" uuid NOT NULL,
	"name" text NOT NULL,
	"position" integer NOT NULL,
	"introduced_version" integer NOT NULL,
	"archived_version" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "master_sheets_id_workbook_uq" UNIQUE("id","master_workbook_id"),
	CONSTRAINT "master_sheets_archive_chk" CHECK (("master_sheets"."archived_at" is null) = ("master_sheets"."archived_version" is null))
);
--> statement-breakpoint
CREATE TABLE "master_workbooks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"category_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"status" "workbook_status" DEFAULT 'DRAFT' NOT NULL,
	"current_version" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "master_workbooks_version_chk" CHECK ("master_workbooks"."current_version" >= 0)
);
--> statement-breakpoint
CREATE TABLE "schema_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"master_workbook_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"change_summary" text,
	"change_set" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"published_by" uuid,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "schema_versions_workbook_version_uq" UNIQUE("master_workbook_id","version"),
	CONSTRAINT "schema_versions_version_chk" CHECK ("schema_versions"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "vendor_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"master_workbook_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"status" "assignment_status" DEFAULT 'ACTIVE' NOT NULL,
	"due_at" timestamp with time zone,
	"notes" text,
	"assigned_by" uuid,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_by" uuid,
	"revoked_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendor_assignments_master_vendor_uq" UNIQUE("master_workbook_id","vendor_id"),
	CONSTRAINT "vendor_assignments_id_master_vendor_uq" UNIQUE("id","master_workbook_id","vendor_id")
);
--> statement-breakpoint
CREATE TABLE "vendor_responses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_sheet_id" uuid NOT NULL,
	"master_sheet_id" uuid NOT NULL,
	"master_row_id" uuid NOT NULL,
	"master_column_id" uuid NOT NULL,
	"value" jsonb,
	"formula" text,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vendor_sheets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_workbook_id" uuid NOT NULL,
	"master_workbook_id" uuid NOT NULL,
	"master_sheet_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "vendor_sheets_workbook_sheet_uq" UNIQUE("vendor_workbook_id","master_sheet_id"),
	CONSTRAINT "vendor_sheets_id_master_sheet_uq" UNIQUE("id","master_sheet_id")
);
--> statement-breakpoint
CREATE TABLE "vendor_workbooks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"assignment_id" uuid NOT NULL,
	"master_workbook_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"status" "vendor_workbook_status" DEFAULT 'NOT_STARTED' NOT NULL,
	"synced_version" integer DEFAULT 0 NOT NULL,
	"last_activity_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendor_workbooks_assignment_uq" UNIQUE("assignment_id"),
	CONSTRAINT "vendor_workbooks_id_master_uq" UNIQUE("id","master_workbook_id"),
	CONSTRAINT "vendor_workbooks_synced_chk" CHECK ("vendor_workbooks"."synced_version" >= 0)
);
--> statement-breakpoint
CREATE TABLE "submissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_workbook_id" uuid NOT NULL,
	"round_number" integer DEFAULT 1 NOT NULL,
	"status" "submission_status" DEFAULT 'SUBMITTED' NOT NULL,
	"synced_version" integer NOT NULL,
	"submitted_by" uuid NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"review_comment" text,
	"reopened_by" uuid,
	"reopened_at" timestamp with time zone,
	"reopen_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "submissions_workbook_round_uq" UNIQUE("vendor_workbook_id","round_number"),
	CONSTRAINT "submissions_round_chk" CHECK ("submissions"."round_number" > 0)
);
--> statement-breakpoint
CREATE TABLE "sync_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"master_workbook_id" uuid NOT NULL,
	"vendor_workbook_id" uuid,
	"target_version" integer NOT NULL,
	"status" "sync_job_status" DEFAULT 'PENDING' NOT NULL,
	"idempotency_key" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"last_error" text,
	"locked_by" text,
	"locked_until" timestamp with time zone,
	"run_after" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"result" jsonb,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sync_jobs_attempts_chk" CHECK ("sync_jobs"."attempts" >= 0 and "sync_jobs"."max_attempts" > 0)
);
--> statement-breakpoint
CREATE TABLE "activity_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_user_id" uuid,
	"actor_role" "user_role",
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid,
	"vendor_id" uuid,
	"master_workbook_id" uuid,
	"vendor_workbook_id" uuid,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"request_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cell_change_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scope" "change_scope" NOT NULL,
	"master_workbook_id" uuid NOT NULL,
	"vendor_workbook_id" uuid,
	"sheet_id" uuid NOT NULL,
	"row_id" uuid NOT NULL,
	"column_id" uuid NOT NULL,
	"old_value" jsonb,
	"new_value" jsonb,
	"old_formula" text,
	"new_formula" text,
	"cell_version" integer,
	"source" "change_source" DEFAULT 'UI' NOT NULL,
	"changed_by" uuid,
	"changed_by_role" "user_role",
	"sync_job_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cell_change_history_scope_chk" CHECK (("cell_change_history"."scope" = 'VENDOR') = ("cell_change_history"."vendor_workbook_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_members" ADD CONSTRAINT "vendor_members_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_members" ADD CONSTRAINT "vendor_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_members" ADD CONSTRAINT "vendor_members_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procurement_categories" ADD CONSTRAINT "procurement_categories_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procurement_categories" ADD CONSTRAINT "procurement_categories_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "master_cells" ADD CONSTRAINT "master_cells_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "master_cells" ADD CONSTRAINT "master_cells_row_fk" FOREIGN KEY ("row_id","sheet_id") REFERENCES "public"."master_rows"("id","sheet_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "master_cells" ADD CONSTRAINT "master_cells_column_fk" FOREIGN KEY ("column_id","sheet_id") REFERENCES "public"."master_columns"("id","sheet_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "master_columns" ADD CONSTRAINT "master_columns_sheet_id_master_sheets_id_fk" FOREIGN KEY ("sheet_id") REFERENCES "public"."master_sheets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "master_rows" ADD CONSTRAINT "master_rows_sheet_id_master_sheets_id_fk" FOREIGN KEY ("sheet_id") REFERENCES "public"."master_sheets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "master_sheets" ADD CONSTRAINT "master_sheets_master_workbook_id_master_workbooks_id_fk" FOREIGN KEY ("master_workbook_id") REFERENCES "public"."master_workbooks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "master_workbooks" ADD CONSTRAINT "master_workbooks_category_id_procurement_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."procurement_categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "master_workbooks" ADD CONSTRAINT "master_workbooks_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schema_versions" ADD CONSTRAINT "schema_versions_master_workbook_id_master_workbooks_id_fk" FOREIGN KEY ("master_workbook_id") REFERENCES "public"."master_workbooks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schema_versions" ADD CONSTRAINT "schema_versions_published_by_users_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_assignments" ADD CONSTRAINT "vendor_assignments_master_workbook_id_master_workbooks_id_fk" FOREIGN KEY ("master_workbook_id") REFERENCES "public"."master_workbooks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_assignments" ADD CONSTRAINT "vendor_assignments_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_assignments" ADD CONSTRAINT "vendor_assignments_assigned_by_users_id_fk" FOREIGN KEY ("assigned_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_assignments" ADD CONSTRAINT "vendor_assignments_revoked_by_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_responses" ADD CONSTRAINT "vendor_responses_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_responses" ADD CONSTRAINT "vendor_responses_sheet_fk" FOREIGN KEY ("vendor_sheet_id","master_sheet_id") REFERENCES "public"."vendor_sheets"("id","master_sheet_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_responses" ADD CONSTRAINT "vendor_responses_row_fk" FOREIGN KEY ("master_row_id","master_sheet_id") REFERENCES "public"."master_rows"("id","sheet_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_responses" ADD CONSTRAINT "vendor_responses_column_fk" FOREIGN KEY ("master_column_id","master_sheet_id") REFERENCES "public"."master_columns"("id","sheet_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_sheets" ADD CONSTRAINT "vendor_sheets_workbook_fk" FOREIGN KEY ("vendor_workbook_id","master_workbook_id") REFERENCES "public"."vendor_workbooks"("id","master_workbook_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_sheets" ADD CONSTRAINT "vendor_sheets_master_sheet_fk" FOREIGN KEY ("master_sheet_id","master_workbook_id") REFERENCES "public"."master_sheets"("id","master_workbook_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_workbooks" ADD CONSTRAINT "vendor_workbooks_assignment_fk" FOREIGN KEY ("assignment_id","master_workbook_id","vendor_id") REFERENCES "public"."vendor_assignments"("id","master_workbook_id","vendor_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_vendor_workbook_id_vendor_workbooks_id_fk" FOREIGN KEY ("vendor_workbook_id") REFERENCES "public"."vendor_workbooks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_submitted_by_users_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_reopened_by_users_id_fk" FOREIGN KEY ("reopened_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_jobs" ADD CONSTRAINT "sync_jobs_master_workbook_id_master_workbooks_id_fk" FOREIGN KEY ("master_workbook_id") REFERENCES "public"."master_workbooks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_jobs" ADD CONSTRAINT "sync_jobs_vendor_workbook_id_vendor_workbooks_id_fk" FOREIGN KEY ("vendor_workbook_id") REFERENCES "public"."vendor_workbooks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_jobs" ADD CONSTRAINT "sync_jobs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_logs" ADD CONSTRAINT "activity_logs_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_logs" ADD CONSTRAINT "activity_logs_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_logs" ADD CONSTRAINT "activity_logs_master_workbook_id_master_workbooks_id_fk" FOREIGN KEY ("master_workbook_id") REFERENCES "public"."master_workbooks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_logs" ADD CONSTRAINT "activity_logs_vendor_workbook_id_vendor_workbooks_id_fk" FOREIGN KEY ("vendor_workbook_id") REFERENCES "public"."vendor_workbooks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cell_change_history" ADD CONSTRAINT "cell_change_history_master_workbook_id_master_workbooks_id_fk" FOREIGN KEY ("master_workbook_id") REFERENCES "public"."master_workbooks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cell_change_history" ADD CONSTRAINT "cell_change_history_vendor_workbook_id_vendor_workbooks_id_fk" FOREIGN KEY ("vendor_workbook_id") REFERENCES "public"."vendor_workbooks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cell_change_history" ADD CONSTRAINT "cell_change_history_changed_by_users_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cell_change_history" ADD CONSTRAINT "cell_change_history_sync_job_id_sync_jobs_id_fk" FOREIGN KEY ("sync_job_id") REFERENCES "public"."sync_jobs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cell_change_history" ADD CONSTRAINT "cell_change_history_sheet_fk" FOREIGN KEY ("sheet_id") REFERENCES "public"."master_sheets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cell_change_history" ADD CONSTRAINT "cell_change_history_row_fk" FOREIGN KEY ("row_id","sheet_id") REFERENCES "public"."master_rows"("id","sheet_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cell_change_history" ADD CONSTRAINT "cell_change_history_column_fk" FOREIGN KEY ("column_id","sheet_id") REFERENCES "public"."master_columns"("id","sheet_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sessions_token_hash_uq" ON "sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_expires_idx" ON "sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_lower_uq" ON "users" USING btree (lower("email"));--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_members_user_uq" ON "vendor_members" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "vendor_members_vendor_idx" ON "vendor_members" USING btree ("vendor_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vendors_code_lower_uq" ON "vendors" USING btree (lower("code"));--> statement-breakpoint
CREATE INDEX "vendors_status_idx" ON "vendors" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "departments_code_lower_uq" ON "departments" USING btree (lower("code"));--> statement-breakpoint
CREATE UNIQUE INDEX "procurement_categories_dept_code_uq" ON "procurement_categories" USING btree ("department_id",lower("code"));--> statement-breakpoint
CREATE INDEX "procurement_categories_dept_idx" ON "procurement_categories" USING btree ("department_id");--> statement-breakpoint
CREATE UNIQUE INDEX "master_cells_row_col_uq" ON "master_cells" USING btree ("row_id","column_id");--> statement-breakpoint
CREATE INDEX "master_cells_sheet_idx" ON "master_cells" USING btree ("sheet_id");--> statement-breakpoint
CREATE INDEX "master_cells_column_idx" ON "master_cells" USING btree ("column_id");--> statement-breakpoint
CREATE INDEX "master_columns_sheet_pos_idx" ON "master_columns" USING btree ("sheet_id","position");--> statement-breakpoint
CREATE INDEX "master_rows_sheet_pos_idx" ON "master_rows" USING btree ("sheet_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "master_sheets_active_name_uq" ON "master_sheets" USING btree ("master_workbook_id",lower("name")) WHERE "master_sheets"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "master_sheets_workbook_pos_idx" ON "master_sheets" USING btree ("master_workbook_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "master_workbooks_code_lower_uq" ON "master_workbooks" USING btree (lower("code"));--> statement-breakpoint
CREATE INDEX "master_workbooks_category_idx" ON "master_workbooks" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "vendor_assignments_vendor_idx" ON "vendor_assignments" USING btree ("vendor_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_responses_cell_uq" ON "vendor_responses" USING btree ("vendor_sheet_id","master_row_id","master_column_id");--> statement-breakpoint
CREATE INDEX "vendor_responses_compare_idx" ON "vendor_responses" USING btree ("master_row_id","master_column_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_workbooks_code_lower_uq" ON "vendor_workbooks" USING btree (lower("code"));--> statement-breakpoint
CREATE INDEX "vendor_workbooks_vendor_idx" ON "vendor_workbooks" USING btree ("vendor_id");--> statement-breakpoint
CREATE INDEX "vendor_workbooks_master_idx" ON "vendor_workbooks" USING btree ("master_workbook_id");--> statement-breakpoint
CREATE INDEX "submissions_status_idx" ON "submissions" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "sync_jobs_idempotency_uq" ON "sync_jobs" USING btree ("idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "sync_jobs_workbook_version_uq" ON "sync_jobs" USING btree ("vendor_workbook_id","target_version") WHERE "sync_jobs"."vendor_workbook_id" is not null;--> statement-breakpoint
CREATE INDEX "sync_jobs_claim_idx" ON "sync_jobs" USING btree ("status","run_after");--> statement-breakpoint
CREATE INDEX "sync_jobs_master_idx" ON "sync_jobs" USING btree ("master_workbook_id");--> statement-breakpoint
CREATE INDEX "activity_logs_entity_idx" ON "activity_logs" USING btree ("entity_type","entity_id","created_at");--> statement-breakpoint
CREATE INDEX "activity_logs_actor_idx" ON "activity_logs" USING btree ("actor_user_id","created_at");--> statement-breakpoint
CREATE INDEX "activity_logs_vendor_idx" ON "activity_logs" USING btree ("vendor_id","created_at");--> statement-breakpoint
CREATE INDEX "activity_logs_created_idx" ON "activity_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "cell_change_history_vendor_cell_idx" ON "cell_change_history" USING btree ("vendor_workbook_id","row_id","column_id","created_at");--> statement-breakpoint
CREATE INDEX "cell_change_history_master_idx" ON "cell_change_history" USING btree ("master_workbook_id","created_at");--> statement-breakpoint
CREATE INDEX "cell_change_history_user_idx" ON "cell_change_history" USING btree ("changed_by","created_at");