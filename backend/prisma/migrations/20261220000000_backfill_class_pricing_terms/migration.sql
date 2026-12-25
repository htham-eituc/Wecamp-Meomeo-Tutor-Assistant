BEGIN;

-- Seed the first default term at cutover. The legacy column stores the
-- currently configured amount and cannot reconstruct older prices.
INSERT INTO public.pricing_terms (
  class_id,
  amount,
  effective_from,
  created_by_user_id
)
SELECT
  c.id,
  c.tuition_amount,
  (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Ho_Chi_Minh')::date,
  c.tutor_id
FROM public.classes AS c
WHERE c.tuition_amount > 0
  AND NOT EXISTS (
    SELECT 1
    FROM public.pricing_terms AS p
    WHERE p.class_id = c.id
      AND p.enrollment_id IS NULL
  );

COMMIT;
