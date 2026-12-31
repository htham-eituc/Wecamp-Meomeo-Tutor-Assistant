BEGIN;

ALTER TABLE public.classes DROP CONSTRAINT classes_policy_check;
ALTER TABLE public.classes
    ADD CONSTRAINT classes_policy_check CHECK (
      (class_type = 'FIXED_GROUP' AND tuition_policy IN ('FIXED_MONTHLY','PER_SCHEDULED_SESSION','PER_ATTENDED_SESSION'))
      OR (class_type = 'FIXED_PRIVATE' AND tuition_policy IN ('FIXED_MONTHLY','PER_SCHEDULED_SESSION','PER_SESSION','HOURLY'))
      OR (class_type = 'FLEXIBLE_PRIVATE' AND tuition_policy IN ('PER_BOOKED_SESSION','PER_SESSION','HOURLY'))
      OR (class_type = 'COURSE' AND tuition_policy IN ('FIXED_COURSE_FEE','PER_SCHEDULED_SESSION'))
      OR (class_type IN ('FIXED_PRIVATE','FLEXIBLE_PRIVATE') AND tuition_policy = 'PREPAID_PACKAGE')
      OR (class_type = 'WORKSHOP' AND tuition_policy = 'ONE_TIME_WORKSHOP_FEE'));

ALTER TABLE public.bill_items
  ADD COLUMN package_sessions integer,
  DROP CONSTRAINT bill_item_source_check,
  ADD CONSTRAINT bill_item_source_check CHECK (
    (item_type = 'SESSION' AND lesson_participant_id IS NOT NULL AND billing_month IS NULL)
    OR (item_type = 'MONTHLY' AND lesson_participant_id IS NULL AND billing_month IS NOT NULL AND EXTRACT(DAY FROM billing_month) = 1)
    OR (item_type IN ('COURSE','WORKSHOP','PREPAID_PACKAGE') AND lesson_participant_id IS NULL AND billing_month IS NULL)),
  ADD CONSTRAINT bill_item_package_sessions_check CHECK (
    (item_type = 'PREPAID_PACKAGE' AND package_sessions IS NOT NULL AND package_sessions > 0
      AND quantity = 1 AND amount = unit_amount AND amount > 0)
    OR (item_type <> 'PREPAID_PACKAGE' AND package_sessions IS NULL));

CREATE UNIQUE INDEX bill_items_one_package_per_bill ON public.bill_items (bill_id)
  WHERE item_type = 'PREPAID_PACKAGE';

ALTER TABLE public.prepaid_session_ledger
  ADD COLUMN package_bill_item_id uuid UNIQUE REFERENCES public.bill_items(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  DROP CONSTRAINT prepaid_reason_check,
  ADD CONSTRAINT prepaid_reason_check CHECK (
    (reason = 'PACKAGE_PURCHASE' AND package_bill_item_id IS NOT NULL
      AND delta_sessions > 0 AND lesson_participant_id IS NULL AND reversal_of_id IS NULL)
    OR (package_bill_item_id IS NULL AND (
      (reason IN ('OPENING_BALANCE','MANUAL_CREDIT') AND delta_sessions > 0 AND lesson_participant_id IS NULL AND reversal_of_id IS NULL)
      OR (reason = 'LESSON_CONSUMPTION' AND delta_sessions = -1 AND lesson_participant_id IS NOT NULL AND reversal_of_id IS NULL)
      OR (reason = 'REVERSAL' AND reversal_of_id IS NOT NULL AND reversal_of_id <> id)
      OR (reason = 'MANUAL_ADJUSTMENT' AND reversal_of_id IS NULL AND lesson_participant_id IS NULL
          AND description IS NOT NULL AND btrim(description) <> '')
    )));

CREATE OR REPLACE FUNCTION meodesk_private.check_prepaid() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE c public.classes%ROWTYPE; original public.prepaid_session_ledger%ROWTYPE;
        balance bigint;
BEGIN
  PERFORM 1 FROM public.enrollments WHERE id = NEW.enrollment_id FOR UPDATE;
  SELECT cl.* INTO c FROM public.classes cl JOIN public.enrollments e ON e.class_id = cl.id WHERE e.id = NEW.enrollment_id;
  IF NOT FOUND OR (c.tuition_policy <> 'PREPAID_PACKAGE' AND (
       c.class_type NOT IN ('FIXED_PRIVATE','FLEXIBLE_PRIVATE')
       OR c.tuition_policy NOT IN ('PER_BOOKED_SESSION', 'HOURLY', 'PER_SCHEDULED_SESSION', 'PER_SESSION')))
     OR c.tutor_id <> NEW.created_by_user_id THEN
    RAISE EXCEPTION 'Prepaid is restricted to the owning Tutor and eligible Private tuition policies' USING ERRCODE = '23514';
  END IF;
  IF NEW.reason = 'PACKAGE_PURCHASE' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.bill_items bi JOIN public.payments p ON p.bill_id = bi.bill_id
      WHERE bi.id = NEW.package_bill_item_id AND bi.item_type = 'PREPAID_PACKAGE'
        AND bi.enrollment_id = NEW.enrollment_id AND bi.package_sessions = NEW.delta_sessions AND bi.voided_at IS NULL
    ) THEN
      RAISE EXCEPTION 'Package credit requires a paid package item of the same enrollment' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.reason = 'LESSON_CONSUMPTION' THEN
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
      OR (NEW.item_type = 'PREPAID_PACKAGE' AND policy = 'PREPAID_PACKAGE')
      OR (NEW.item_type = 'WORKSHOP' AND policy = 'ONE_TIME_WORKSHOP_FEE')) THEN
    RAISE EXCEPTION 'Bill item type must match the Class tuition policy' USING ERRCODE = '23514';
  END IF;
  IF NEW.item_type = 'PREPAID_PACKAGE' AND EXISTS (
    SELECT 1 FROM public.bill_items item JOIN public.bills issued ON issued.id = item.bill_id
    WHERE item.enrollment_id = NEW.enrollment_id AND item.item_type = 'PREPAID_PACKAGE'
      AND item.voided_at IS NULL AND issued.status = 'ISSUED'
      AND NOT EXISTS (SELECT 1 FROM public.payments p WHERE p.bill_id = issued.id)
  ) THEN
    RAISE EXCEPTION 'Enrollment already has an unpaid package bill' USING ERRCODE = '23514';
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

-- The application takes the Enrollment lock before the Bill lock, like void/issue.
-- The credit is committed with the payment, or both writes roll back.
CREATE FUNCTION meodesk_private.credit_paid_package() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO public.prepaid_session_ledger
    (enrollment_id, package_bill_item_id, delta_sessions, reason, created_by_user_id)
  SELECT bi.enrollment_id, bi.id, bi.package_sessions, 'PACKAGE_PURCHASE', c.tutor_id
  FROM public.bill_items bi
  JOIN public.enrollments e ON e.id = bi.enrollment_id
  JOIN public.classes c ON c.id = e.class_id
  WHERE bi.bill_id = NEW.bill_id AND bi.item_type = 'PREPAID_PACKAGE' AND bi.voided_at IS NULL;
  RETURN NEW;
END;
$$;

CREATE TRIGGER payment_credit_package AFTER INSERT ON public.payments
FOR EACH ROW EXECUTE FUNCTION meodesk_private.credit_paid_package();

COMMIT;
