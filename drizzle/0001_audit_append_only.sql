-- Audit tables are append-only: reject UPDATE and DELETE (including from application bugs).
-- Maintenance that must rewrite history needs a deliberate, privileged migration that
-- drops these triggers first.
CREATE OR REPLACE FUNCTION forbid_audit_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% on % is not allowed: audit records are append-only', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'integrity_constraint_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER activity_logs_append_only
  BEFORE UPDATE OR DELETE ON activity_logs
  FOR EACH ROW EXECUTE FUNCTION forbid_audit_mutation();
--> statement-breakpoint
CREATE TRIGGER cell_change_history_append_only
  BEFORE UPDATE OR DELETE ON cell_change_history
  FOR EACH ROW EXECUTE FUNCTION forbid_audit_mutation();
