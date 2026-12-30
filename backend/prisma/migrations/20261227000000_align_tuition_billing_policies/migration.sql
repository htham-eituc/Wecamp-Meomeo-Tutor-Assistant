BEGIN;

-- PER_SESSION was added to the enum in 20261218; align the dependent rules.

ALTER TABLE public.classes DROP CONSTRAINT classes_policy_check;
ALTER TABLE public.classes
    ADD CONSTRAINT classes_policy_check CHECK (
      (class_type = 'FIXED_GROUP' AND tuition_policy IN ('FIXED_MONTHLY','PER_SCHEDULED_SESSION','PER_ATTENDED_SESSION'))
      OR (class_type = 'FIXED_PRIVATE' AND tuition_policy IN ('FIXED_MONTHLY','PER_SCHEDULED_SESSION','PER_SESSION','HOURLY'))
      OR (class_type = 'FLEXIBLE_PRIVATE' AND tuition_policy IN ('PER_BOOKED_SESSION','PER_SESSION','HOURLY'))
      OR (class_type = 'COURSE' AND tuition_policy IN ('FIXED_COURSE_FEE','PER_SCHEDULED_SESSION'))
      OR (class_type = 'WORKSHOP' AND tuition_policy = 'ONE_TIME_WORKSHOP_FEE'));

CREATE OR REPLACE FUNCTION meodesk_private.check_participant() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE policy public.tuition_policy;
BEGIN
  SELECT c.tuition_policy INTO policy FROM public.lesson_sessions s JOIN public.classes c ON c.id = s.class_id
    JOIN public.enrollments e ON e.class_id = s.class_id WHERE s.id = NEW.lesson_session_id AND e.id = NEW.enrollment_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Participant Enrollment must belong to Session Class' USING ERRCODE = '23514'; END IF;
  IF (policy IN ('PER_SCHEDULED_SESSION','PER_ATTENDED_SESSION','HOURLY','PER_BOOKED_SESSION','PER_SESSION')) <> (NEW.unit_rate_snapshot IS NOT NULL) THEN
    RAISE EXCEPTION 'Session rate snapshot does not match policy' USING ERRCODE = '23514';
  END IF;
  IF NEW.make_up_for_participant_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.lesson_participants p JOIN public.enrollments old_e ON old_e.id = p.enrollment_id
      JOIN public.enrollments new_e ON new_e.id = NEW.enrollment_id
    WHERE p.id = NEW.make_up_for_participant_id AND old_e.student_id = new_e.student_id
      AND old_e.class_id = new_e.class_id AND p.lesson_session_id <> NEW.lesson_session_id) THEN
    RAISE EXCEPTION 'Make-up must reference another session of the same Student and Class' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION meodesk_private.check_prepaid() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE c public.classes%ROWTYPE; original public.prepaid_session_ledger%ROWTYPE;
        balance bigint;
BEGIN
  PERFORM 1 FROM public.enrollments WHERE id = NEW.enrollment_id FOR UPDATE;
  SELECT cl.* INTO c FROM public.classes cl JOIN public.enrollments e ON e.class_id = cl.id WHERE e.id = NEW.enrollment_id;
  IF NOT FOUND OR c.class_type NOT IN ('FIXED_PRIVATE','FLEXIBLE_PRIVATE')
     OR c.tuition_policy NOT IN ('PER_BOOKED_SESSION', 'HOURLY', 'PER_SCHEDULED_SESSION', 'PER_SESSION')
     OR c.tutor_id <> NEW.created_by_user_id THEN
    RAISE EXCEPTION 'Prepaid is restricted to the owning Tutor and eligible Private tuition policies' USING ERRCODE = '23514';
  END IF;
  IF NEW.reason = 'LESSON_CONSUMPTION' THEN
    IF NOT EXISTS (SELECT 1 FROM public.lesson_participants p JOIN public.lesson_sessions s ON s.id = p.lesson_session_id
      WHERE p.id = NEW.lesson_participant_id AND p.enrollment_id = NEW.enrollment_id
        AND p.attendance_status = 'PRESENT' AND s.status = 'COMPLETED'
        AND p.billability_override IS DISTINCT FROM FALSE) THEN
      RAISE EXCEPTION 'Consumption requires a completed Present, non-included-makeup participant' USING ERRCODE = '23514';
    END IF;
    IF meodesk_private.has_active_consumption(NEW.lesson_participant_id) OR EXISTS (
      SELECT 1 FROM public.bill_items WHERE lesson_participant_id = NEW.lesson_participant_id AND item_type = 'SESSION' AND voided_at IS NULL) THEN
      RAISE EXCEPTION 'Participant already covered by prepaid or an active bill item' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.reason = 'REVERSAL' THEN
    SELECT * INTO original FROM public.prepaid_session_ledger WHERE id = NEW.reversal_of_id;
    IF NOT FOUND OR original.reason = 'REVERSAL' OR original.enrollment_id <> NEW.enrollment_id
       OR original.lesson_participant_id IS DISTINCT FROM NEW.lesson_participant_id
       OR original.delta_sessions::bigint <> -(NEW.delta_sessions::bigint) THEN
      RAISE EXCEPTION 'Reversal must exactly offset a non-reversal entry of the same Enrollment/participant' USING ERRCODE = '23514';
    END IF;
  END IF;
  SELECT COALESCE(sum(delta_sessions),0) INTO balance FROM public.prepaid_session_ledger WHERE enrollment_id = NEW.enrollment_id;
  IF balance + NEW.delta_sessions < 0 THEN RAISE EXCEPTION 'Prepaid balance cannot be negative' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION meodesk_private.guard_bill_item() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE b public.bills%ROWTYPE; policy public.tuition_policy;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Bill items must be voided, not deleted' USING ERRCODE = '23514'; END IF;
  PERFORM 1 FROM public.enrollments WHERE id = NEW.enrollment_id FOR UPDATE;
  SELECT * INTO b FROM public.bills WHERE id = NEW.bill_id FOR UPDATE;
  IF NOT FOUND OR b.enrollment_id <> NEW.enrollment_id OR EXISTS (SELECT 1 FROM public.payments WHERE bill_id = NEW.bill_id) THEN
    RAISE EXCEPTION 'Bill item must belong to an unpaid Bill of the same Enrollment' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(OLD) - 'voided_at') IS DISTINCT FROM (to_jsonb(NEW) - 'voided_at')
       OR OLD.voided_at IS NOT NULL OR NEW.voided_at IS NULL THEN
      RAISE EXCEPTION 'Bill items are immutable except for one-time voiding' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF b.status <> 'ISSUED' OR NEW.voided_at IS NOT NULL THEN
    RAISE EXCEPTION 'New bill items require an issued Bill and active source' USING ERRCODE = '23514';
  END IF;
  SELECT c.tuition_policy INTO policy FROM public.enrollments e JOIN public.classes c ON c.id = e.class_id WHERE e.id = NEW.enrollment_id;
  IF NOT ((NEW.item_type = 'SESSION' AND policy IN ('PER_SCHEDULED_SESSION','PER_ATTENDED_SESSION','HOURLY','PER_BOOKED_SESSION','PER_SESSION'))
      OR (NEW.item_type = 'MONTHLY' AND policy = 'FIXED_MONTHLY')
      OR (NEW.item_type = 'COURSE' AND policy = 'FIXED_COURSE_FEE')
      OR (NEW.item_type = 'WORKSHOP' AND policy = 'ONE_TIME_WORKSHOP_FEE')) THEN
    RAISE EXCEPTION 'Bill item type must match the Class tuition policy' USING ERRCODE = '23514';
  END IF;
  IF NEW.item_type = 'SESSION' THEN
    IF NOT EXISTS (SELECT 1 FROM public.lesson_participants p JOIN public.lesson_sessions s ON s.id = p.lesson_session_id
      WHERE p.id = NEW.lesson_participant_id AND p.enrollment_id = NEW.enrollment_id AND s.status = 'COMPLETED') THEN
      RAISE EXCEPTION 'SESSION item requires a completed participant of the same Enrollment' USING ERRCODE = '23514';
    END IF;
    IF meodesk_private.has_active_consumption(NEW.lesson_participant_id) THEN
      RAISE EXCEPTION 'Participant already covered by prepaid' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END; $$;

ALTER TABLE public.bills ADD CONSTRAINT bill_void_reason_check
  CHECK (status <> 'VOID' OR (void_reason IS NOT NULL AND btrim(void_reason) <> ''));

COMMIT;
