-- Keep only the newest 1000 audit entries in activity_logs.
-- activity_logs stays append-only for the application: UPDATE is always refused, and DELETE is refused too unless it
-- happens inside prune_activity_logs(), which switches a transaction-local flag on, removes everything older than
-- the newest `keep` rows, and switches it off again. cell_change_history is untouched (still fully append-only).
CREATE OR REPLACE FUNCTION forbid_audit_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND TG_TABLE_NAME = 'activity_logs' AND current_setting('app.audit_prune', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% on % is not allowed: audit records are append-only', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'integrity_constraint_violation';
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION prune_activity_logs(keep integer DEFAULT 1000) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE removed integer;
BEGIN
  IF keep < 100 THEN
    RAISE EXCEPTION 'prune_activity_logs: refusing to keep fewer than 100 entries';
  END IF;
  PERFORM set_config('app.audit_prune', 'on', true);
  DELETE FROM activity_logs
   WHERE id IN (SELECT id FROM activity_logs ORDER BY created_at DESC, id DESC OFFSET keep);
  GET DIAGNOSTICS removed = ROW_COUNT;
  PERFORM set_config('app.audit_prune', 'off', true);
  RETURN removed;
END;
$$;
