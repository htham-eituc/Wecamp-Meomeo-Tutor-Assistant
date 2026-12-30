BEGIN;

DO $$
BEGIN
  UPDATE storage.buckets
  SET file_size_limit = 5242880,
      allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']
  WHERE id = 'chat-images' AND public IS FALSE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expected chat-images to be a private bucket';
  END IF;
END;
$$;

COMMIT;
