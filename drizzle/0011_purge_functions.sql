-- Permanent deletion of ARCHIVED master workbooks, vendors and packages (Admin "Delete permanently").
-- The audit tables stay append-only for the application. The ONLY way to remove their rows is through the
-- purge_* functions below: each one switches a transaction-local flag on, deletes, and switches it off again.
-- Each public function refuses to run unless the item is already archived.
CREATE OR REPLACE FUNCTION forbid_audit_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND TG_TABLE_NAME = 'activity_logs' AND current_setting('app.audit_prune', true) = 'on' THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'DELETE' AND TG_TABLE_NAME IN ('activity_logs', 'cell_change_history') AND current_setting('app.audit_purge', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% on % is not allowed: audit records are append-only', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'integrity_constraint_violation';
END;
$$;
--> statement-breakpoint
-- Internal: removes vendor workbooks and everything that hangs off them. Caller has the audit flag on.
CREATE OR REPLACE FUNCTION _purge_vendor_workbooks(ids uuid[]) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ids IS NULL OR cardinality(ids) = 0 THEN RETURN; END IF;
  DELETE FROM cell_change_history WHERE vendor_workbook_id = ANY(ids);
  DELETE FROM activity_logs WHERE vendor_workbook_id = ANY(ids);
  DELETE FROM notification_log WHERE vendor_workbook_id = ANY(ids) OR visit_id IN (SELECT id FROM workbook_visits WHERE vendor_workbook_id = ANY(ids));
  DELETE FROM workbook_sessions WHERE vendor_workbook_id = ANY(ids);
  DELETE FROM workbook_visits WHERE vendor_workbook_id = ANY(ids);
  DELETE FROM workbook_reminder_settings WHERE vendor_workbook_id = ANY(ids);
  DELETE FROM submissions WHERE vendor_workbook_id = ANY(ids);
  DELETE FROM sync_jobs WHERE vendor_workbook_id = ANY(ids);
  DELETE FROM vendor_responses WHERE vendor_sheet_id IN (SELECT id FROM vendor_sheets WHERE vendor_workbook_id = ANY(ids));
  DELETE FROM vendor_sheets WHERE vendor_workbook_id = ANY(ids);
  DELETE FROM vendor_workbook_users WHERE vendor_workbook_id = ANY(ids);
  DELETE FROM vendor_workbooks WHERE id = ANY(ids);
END;
$$;
--> statement-breakpoint
-- Internal: removes one master workbook with all its vendor copies, assignments, sheets, rows, columns, cells and history.
CREATE OR REPLACE FUNCTION _purge_master_workbook(p_id uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE vws uuid[];
BEGIN
  SELECT coalesce(array_agg(id), '{}') INTO vws FROM vendor_workbooks WHERE master_workbook_id = p_id;
  DELETE FROM cell_change_history WHERE master_workbook_id = p_id;
  PERFORM _purge_vendor_workbooks(vws);
  DELETE FROM activity_logs WHERE master_workbook_id = p_id;
  DELETE FROM sync_jobs WHERE master_workbook_id = p_id;
  DELETE FROM vendor_assignments WHERE master_workbook_id = p_id;
  DELETE FROM master_cells WHERE sheet_id IN (SELECT id FROM master_sheets WHERE master_workbook_id = p_id);
  DELETE FROM master_rows WHERE sheet_id IN (SELECT id FROM master_sheets WHERE master_workbook_id = p_id);
  DELETE FROM master_columns WHERE sheet_id IN (SELECT id FROM master_sheets WHERE master_workbook_id = p_id);
  DELETE FROM master_sheets WHERE master_workbook_id = p_id;
  DELETE FROM schema_versions WHERE master_workbook_id = p_id;
  DELETE FROM master_workbooks WHERE id = p_id;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION purge_master_workbook(p_id uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE st text;
BEGIN
  SELECT status::text INTO st FROM master_workbooks WHERE id = p_id;
  IF st IS NULL THEN RAISE EXCEPTION 'purge_master_workbook: workbook not found' USING ERRCODE = 'no_data_found'; END IF;
  IF st <> 'ARCHIVED' THEN RAISE EXCEPTION 'purge_master_workbook: archive the workbook first' USING ERRCODE = 'check_violation'; END IF;
  PERFORM set_config('app.audit_purge', 'on', true);
  PERFORM _purge_master_workbook(p_id);
  PERFORM set_config('app.audit_purge', 'off', true);
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION purge_category(p_id uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE st text; wb uuid;
BEGIN
  SELECT status::text INTO st FROM procurement_categories WHERE id = p_id;
  IF st IS NULL THEN RAISE EXCEPTION 'purge_category: package not found' USING ERRCODE = 'no_data_found'; END IF;
  IF st <> 'ARCHIVED' THEN RAISE EXCEPTION 'purge_category: archive the package first' USING ERRCODE = 'check_violation'; END IF;
  PERFORM set_config('app.audit_purge', 'on', true);
  FOR wb IN SELECT id FROM master_workbooks WHERE category_id = p_id LOOP
    PERFORM _purge_master_workbook(wb);
  END LOOP;
  DELETE FROM procurement_categories WHERE id = p_id;
  PERFORM set_config('app.audit_purge', 'off', true);
END;
$$;
--> statement-breakpoint
-- Removes the vendor, its workbooks and assignments, and its user accounts. A user account that is still referenced
-- elsewhere is deactivated instead of deleted.
CREATE OR REPLACE FUNCTION purge_vendor(p_id uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE st text; vws uuid[]; uids uuid[]; u uuid;
BEGIN
  SELECT status::text INTO st FROM vendors WHERE id = p_id;
  IF st IS NULL THEN RAISE EXCEPTION 'purge_vendor: vendor not found' USING ERRCODE = 'no_data_found'; END IF;
  IF st <> 'ARCHIVED' THEN RAISE EXCEPTION 'purge_vendor: archive the vendor first' USING ERRCODE = 'check_violation'; END IF;
  PERFORM set_config('app.audit_purge', 'on', true);
  SELECT coalesce(array_agg(id), '{}') INTO vws FROM vendor_workbooks WHERE vendor_id = p_id;
  SELECT coalesce(array_agg(user_id), '{}') INTO uids FROM vendor_members WHERE vendor_id = p_id;
  PERFORM _purge_vendor_workbooks(vws);
  DELETE FROM activity_logs WHERE vendor_id = p_id;
  DELETE FROM vendor_assignments WHERE vendor_id = p_id;
  DELETE FROM vendor_members WHERE vendor_id = p_id;
  FOREACH u IN ARRAY uids LOOP
    BEGIN
      DELETE FROM activity_logs WHERE actor_user_id = u;
      DELETE FROM users WHERE id = u;
    EXCEPTION WHEN foreign_key_violation THEN
      UPDATE users SET is_active = false WHERE id = u;
    END;
  END LOOP;
  DELETE FROM vendors WHERE id = p_id;
  PERFORM set_config('app.audit_purge', 'off', true);
END;
$$;
