CREATE TABLE "network_usage_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"tab_id" text DEFAULT '' NOT NULL,
	"view_id" text DEFAULT '' NOT NULL,
	"page" text DEFAULT '' NOT NULL,
	"method" text NOT NULL,
	"route" text NOT NULL,
	"actor" text DEFAULT 'admin' NOT NULL,
	"sheet_id" uuid DEFAULT '00000000-0000-0000-0000-000000000000' NOT NULL,
	"queries" integer DEFAULT 0 NOT NULL,
	"db_bytes" bigint DEFAULT 0 NOT NULL,
	"ms" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX "network_usage_events_at_idx" ON "network_usage_events" USING btree ("at");--> statement-breakpoint
CREATE INDEX "network_usage_events_tab_idx" ON "network_usage_events" USING btree ("tab_id","at");