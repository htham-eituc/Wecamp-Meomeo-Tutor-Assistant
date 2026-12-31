BEGIN;

CREATE TABLE public.attendance_audit_events (
    id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
    lesson_session_id UUID NOT NULL REFERENCES public.lesson_sessions(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    lesson_participant_id UUID NOT NULL REFERENCES public.lesson_participants(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    changed_by_user_id UUID NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    previous_attendance_status public.attendance_status NOT NULL,
    new_attendance_status public.attendance_status NOT NULL,
    changed_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT attendance_audit_status_changed CHECK (previous_attendance_status <> new_attendance_status)
);

CREATE INDEX attendance_audit_participant_history ON public.attendance_audit_events (lesson_participant_id, changed_at);
CREATE INDEX attendance_audit_lesson_history ON public.attendance_audit_events (lesson_session_id, changed_at);

-- participant_stable_links already prevents moving a participant to another lesson.
CREATE FUNCTION meodesk_private.check_attendance_audit() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.lesson_participants p
        JOIN public.lesson_sessions s ON s.id = p.lesson_session_id
        WHERE p.id = NEW.lesson_participant_id AND s.id = NEW.lesson_session_id
          AND s.tutor_id = NEW.changed_by_user_id
          AND p.attendance_status = NEW.new_attendance_status
    ) THEN
        RAISE EXCEPTION 'Invalid attendance audit context' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER attendance_audit_context BEFORE INSERT ON public.attendance_audit_events
    FOR EACH ROW EXECUTE FUNCTION meodesk_private.check_attendance_audit();
CREATE TRIGGER attendance_audit_immutable BEFORE UPDATE OR DELETE ON public.attendance_audit_events
    FOR EACH ROW EXECUTE FUNCTION meodesk_private.reject_mutation();

ALTER TABLE public.attendance_audit_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.attendance_audit_events FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION meodesk_private.check_attendance_audit() FROM PUBLIC, anon, authenticated;

COMMIT;
