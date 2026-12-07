DROP INDEX "vendors_code_lower_uq";--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "department_id" uuid;--> statement-breakpoint
ALTER TABLE "vendors" ADD COLUMN "department_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "vendors_dept_code_lower_uq" ON "vendors" USING btree ("department_id",lower("code"));--> statement-breakpoint
CREATE INDEX "vendors_department_idx" ON "vendors" USING btree ("department_id");
--> statement-breakpoint
INSERT INTO "departments" ("code", "name") SELECT 'BHQ', 'BHQ' WHERE EXISTS (SELECT 1 FROM "vendors") AND NOT EXISTS (SELECT 1 FROM "departments" WHERE lower("code") = 'bhq');--> statement-breakpoint
UPDATE "vendors" SET "department_id" = (SELECT "id" FROM "departments" WHERE lower("code") = 'bhq' LIMIT 1) WHERE "department_id" IS NULL;
