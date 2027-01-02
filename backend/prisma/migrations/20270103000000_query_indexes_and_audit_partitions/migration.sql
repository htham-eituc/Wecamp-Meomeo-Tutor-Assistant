-- Atomic index builds and audit-table replacement. Pause application writers and confirm a backup.
-- Standard index builds are intentional: CONCURRENTLY is not allowed in this transaction.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15min';
SET LOCAL TIME ZONE 'UTC';

-- These write-blocking index locks are held until COMMIT. Build before taking
-- the audit ACCESS EXCLUSIVE lock to avoid extending the audit copy's lock window.
CREATE INDEX bills_enrollment_issue_history
    ON public.bills (enrollment_id, issued_at DESC, id DESC);
CREATE INDEX bill_items_latest_prepaid_package
    ON public.bill_items (enrollment_id, created_at DESC, id DESC)
    WHERE item_type = 'PREPAID_PACKAGE';
CREATE INDEX notifications_active_history
    ON public.notifications (recipient_user_id, created_at DESC, id DESC)
    WHERE deleted_at IS NULL;

LOCK TABLE public.attendance_audit_events IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_constraint
               WHERE contype = 'f' AND confrelid = 'public.attendance_audit_events'::regclass) THEN
        RAISE EXCEPTION 'Audit table has incoming foreign keys; review the partition migration';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.attendance_audit_events'::regclass)
       OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.attendance_audit_events'::regclass
                  AND NOT tgisinternal AND tgname NOT IN ('attendance_audit_context', 'attendance_audit_immutable')) THEN
        RAISE EXCEPTION 'Audit table has additional policies or triggers; review before replacing it';
    END IF;
END;
$$;

ALTER TABLE public.attendance_audit_events RENAME TO attendance_audit_events_unpartitioned;
ALTER INDEX public.attendance_audit_events_pkey RENAME TO attendance_audit_events_unpartitioned_pkey;
ALTER INDEX public.attendance_audit_participant_history RENAME TO attendance_audit_participant_history_old;
ALTER INDEX public.attendance_audit_lesson_history RENAME TO attendance_audit_lesson_history_old;

CREATE TABLE public.attendance_audit_events (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    lesson_session_id UUID NOT NULL REFERENCES public.lesson_sessions(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    lesson_participant_id UUID NOT NULL REFERENCES public.lesson_participants(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    changed_by_user_id UUID NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    previous_attendance_status public.attendance_status NOT NULL,
    new_attendance_status public.attendance_status NOT NULL,
    changed_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT attendance_audit_events_pkey PRIMARY KEY (id, changed_at),
    CONSTRAINT attendance_audit_status_changed CHECK (previous_attendance_status <> new_attendance_status)
) PARTITION BY RANGE (changed_at);

CREATE INDEX attendance_audit_participant_history ON public.attendance_audit_events (lesson_participant_id, changed_at);
CREATE INDEX attendance_audit_lesson_history ON public.attendance_audit_events (lesson_session_id, changed_at);

-- Owner-invoked only. Preserve the source owner/ACL, with the existing browser-role denial.
-- Apply this to children too: direct child access does not use the parent's RLS.
CREATE FUNCTION meodesk_private.secure_attendance_audit_relation(target_table regclass, source_table regclass)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
    source_owner oid;
    entry record;
    recipient text;
BEGIN
    SELECT relowner INTO STRICT source_owner FROM pg_class WHERE oid = source_table;
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', target_table);
    EXECUTE format('ALTER TABLE %s OWNER TO %I', target_table, pg_get_userbyid(source_owner));
    FOR entry IN
        SELECT DISTINCT acl.grantee FROM pg_class c,
            LATERAL aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) acl
        WHERE c.oid = target_table AND acl.grantee <> c.relowner
    LOOP
        recipient := CASE WHEN entry.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(entry.grantee)) END;
        EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE %s FROM %s', target_table, recipient);
    END LOOP;
    FOR entry IN
        SELECT acl.* FROM pg_class c,
            LATERAL aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) acl
        WHERE c.oid = source_table AND acl.grantee <> 0
          AND pg_get_userbyid(acl.grantee) NOT IN ('anon', 'authenticated')
    LOOP
        EXECUTE format('GRANT %s ON TABLE %s TO %I%s', entry.privilege_type, target_table,
            pg_get_userbyid(entry.grantee), CASE WHEN entry.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END);
    END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION meodesk_private.secure_attendance_audit_relation(regclass, regclass) FROM PUBLIC, anon, authenticated, service_role;

SELECT meodesk_private.secure_attendance_audit_relation(
    'public.attendance_audit_events', 'public.attendance_audit_events_unpartitioned');
CREATE TABLE public.attendance_audit_events_default PARTITION OF public.attendance_audit_events DEFAULT;
SELECT meodesk_private.secure_attendance_audit_relation(
    'public.attendance_audit_events_default', 'public.attendance_audit_events');

-- Creates one UTC month, idempotently. A missed maintenance run can leave rows in
-- DEFAULT; redistribute them without changing event values or disabling live triggers.
CREATE FUNCTION meodesk_private.ensure_attendance_audit_month(requested_month date)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
    month_date date;
    lower_bound timestamptz;
    upper_bound timestamptz;
    partition_name text;
    existing_table regclass;
    has_backlog boolean;
    original_count bigint;
    moved_count bigint;
    remaining_count bigint;
BEGIN
    IF requested_month IS NULL OR NOT isfinite(requested_month)
       OR requested_month < DATE '0001-01-01' OR requested_month >= DATE '10000-01-01' THEN
        RAISE EXCEPTION 'Use a finite partition month in years 1 through 9999';
    END IF;
    month_date := date_trunc('month', requested_month::timestamp)::date;
    lower_bound := month_date::timestamp AT TIME ZONE 'UTC';
    upper_bound := (month_date + INTERVAL '1 month')::timestamp AT TIME ZONE 'UTC';
    partition_name := 'attendance_audit_events_y' || to_char(month_date, 'YYYY') || 'm' || to_char(month_date, 'MM');

    LOCK TABLE public.attendance_audit_events IN ACCESS EXCLUSIVE MODE;
    existing_table := to_regclass(format('public.%I', partition_name));
    IF existing_table IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM pg_inherits
                       WHERE inhrelid = existing_table AND inhparent = 'public.attendance_audit_events'::regclass) THEN
            RAISE EXCEPTION 'Partition name % is occupied by an unrelated table', partition_name;
        END IF;
        RETURN;
    END IF;
    LOCK TABLE public.attendance_audit_events_default IN ACCESS EXCLUSIVE MODE;
    SELECT EXISTS (SELECT 1 FROM public.attendance_audit_events_default
                   WHERE changed_at >= lower_bound AND changed_at < upper_bound) INTO has_backlog;
    IF NOT has_backlog THEN
        EXECUTE format('CREATE TABLE public.%I PARTITION OF public.attendance_audit_events FOR VALUES FROM (%L) TO (%L)',
                       partition_name, lower_bound, upper_bound);
        PERFORM meodesk_private.secure_attendance_audit_relation(
            to_regclass(format('public.%I', partition_name)), 'public.attendance_audit_events');
        RETURN;
    END IF;

    -- Detached heaps have no INSERT context trigger. Historical events need not
    -- match the participant's *current* status, so copy before attaching them.
    EXECUTE format('CREATE TABLE public.%I (LIKE public.attendance_audit_events INCLUDING ALL)', partition_name);
    CREATE TABLE public.attendance_audit_events_default_next (LIKE public.attendance_audit_events INCLUDING ALL);
    PERFORM meodesk_private.secure_attendance_audit_relation(
        to_regclass(format('public.%I', partition_name)), 'public.attendance_audit_events');
    PERFORM meodesk_private.secure_attendance_audit_relation(
        'public.attendance_audit_events_default_next', 'public.attendance_audit_events');
    SELECT count(*) INTO original_count FROM public.attendance_audit_events_default;
    EXECUTE format('INSERT INTO public.%I SELECT * FROM public.attendance_audit_events_default WHERE changed_at >= $1 AND changed_at < $2', partition_name)
        USING lower_bound, upper_bound;
    GET DIAGNOSTICS moved_count = ROW_COUNT;
    INSERT INTO public.attendance_audit_events_default_next
        SELECT * FROM public.attendance_audit_events_default WHERE changed_at < lower_bound OR changed_at >= upper_bound;
    GET DIAGNOSTICS remaining_count = ROW_COUNT;
    IF moved_count + remaining_count <> original_count THEN
        RAISE EXCEPTION 'Audit partition redistribution row count mismatch';
    END IF;

    ALTER TABLE public.attendance_audit_events DETACH PARTITION public.attendance_audit_events_default;
    EXECUTE format('ALTER TABLE public.attendance_audit_events ATTACH PARTITION public.%I FOR VALUES FROM (%L) TO (%L)',
                   partition_name, lower_bound, upper_bound);
    -- RESTRICT is intentional; unexpected dependencies abort and roll back the whole operation.
    DROP TABLE public.attendance_audit_events_default;
    ALTER TABLE public.attendance_audit_events_default_next RENAME TO attendance_audit_events_default;
    ALTER TABLE public.attendance_audit_events ATTACH PARTITION public.attendance_audit_events_default DEFAULT;
END;
$$;
REVOKE ALL ON FUNCTION meodesk_private.ensure_attendance_audit_month(date) FROM PUBLIC, anon, authenticated, service_role;

DO $$
DECLARE
    month_date date;
    before_count bigint;
    copied_count bigint;
BEGIN
    -- Sparse histories do not create empty partitions for every intervening month.
    FOR month_date IN
        SELECT DISTINCT date_trunc('month', changed_at AT TIME ZONE 'UTC')::date
        FROM public.attendance_audit_events_unpartitioned
        WHERE isfinite(changed_at) AND changed_at >= TIMESTAMPTZ '0001-01-01 00:00:00+00'
          AND changed_at < TIMESTAMPTZ '10000-01-01 00:00:00+00'
        UNION
        SELECT (date_trunc('month', CURRENT_TIMESTAMP AT TIME ZONE 'UTC') + n * INTERVAL '1 month')::date
        FROM generate_series(-1, 12) AS horizon(n)
    LOOP
        PERFORM meodesk_private.ensure_attendance_audit_month(month_date);
    END LOOP;
    SELECT count(*) INTO before_count FROM public.attendance_audit_events_unpartitioned;
    INSERT INTO public.attendance_audit_events SELECT * FROM public.attendance_audit_events_unpartitioned;
    GET DIAGNOSTICS copied_count = ROW_COUNT;
    IF copied_count <> before_count THEN RAISE EXCEPTION 'Audit backfill row count mismatch'; END IF;
END;
$$;

-- Reuse the original context and append-only functions after the historical copy.
-- PostgreSQL clones these row triggers onto every existing/future partition.
CREATE TRIGGER attendance_audit_context BEFORE INSERT ON public.attendance_audit_events
    FOR EACH ROW EXECUTE FUNCTION meodesk_private.check_attendance_audit();
CREATE TRIGGER attendance_audit_immutable BEFORE UPDATE OR DELETE ON public.attendance_audit_events
    FOR EACH ROW EXECUTE FUNCTION meodesk_private.reject_mutation();
DROP TABLE public.attendance_audit_events_unpartitioned;
ANALYZE public.attendance_audit_events;
COMMIT;
