BEGIN;

ALTER TABLE public.enrollments
    ADD COLUMN participation_ends_at TIMESTAMPTZ(6),
    ADD COLUMN cancelled_at TIMESTAMPTZ(6);

ALTER TABLE public.enrollments DROP CONSTRAINT enrollment_no_overlap;
ALTER TABLE public.enrollments ADD CONSTRAINT enrollment_no_overlap
    EXCLUDE USING gist (class_id WITH =, student_id WITH =, daterange(starts_on, ends_on, '[]') WITH &&)
    WHERE (cancelled_at IS NULL);

COMMIT;
