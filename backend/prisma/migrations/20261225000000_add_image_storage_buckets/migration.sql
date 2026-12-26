BEGIN;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('avatars', 'avatars', true, 1048576, ARRAY['image/jpeg', 'image/png', 'image/webp']),
  ('chat-images', 'chat-images', false, NULL, NULL)
ON CONFLICT (id) DO NOTHING;

-- Keep existing files and settings. Abort if a bucket has the wrong visibility.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM storage.buckets
    WHERE id = 'avatars' AND name = 'avatars' AND public IS TRUE
  ) THEN
    RAISE EXCEPTION 'Expected avatars to be a public bucket';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM storage.buckets
    WHERE id = 'chat-images' AND name = 'chat-images' AND public IS FALSE
  ) THEN
    RAISE EXCEPTION 'Expected chat-images to be a private bucket';
  END IF;
END;
$$;

-- Keep the two buckets scoped even if the project has broader permissive policies.
-- Public avatar URLs are served separately from authenticated Storage operations.
CREATE POLICY meodesk_image_storage_scope
ON storage.objects AS RESTRICTIVE
FOR ALL TO anon, authenticated
USING (
  bucket_id NOT IN ('avatars', 'chat-images')
  OR (bucket_id = 'avatars' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text)
)
WITH CHECK (
  bucket_id NOT IN ('avatars', 'chat-images')
  OR (bucket_id = 'avatars' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text)
);

CREATE POLICY meodesk_avatar_insert
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'avatars' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
);

-- Supabase requires SELECT permission as well as DELETE to remove a file.
CREATE POLICY meodesk_avatar_select
ON storage.objects FOR SELECT TO authenticated
USING (
  bucket_id = 'avatars' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
);

CREATE POLICY meodesk_avatar_delete
ON storage.objects FOR DELETE TO authenticated
USING (
  bucket_id = 'avatars' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
);

-- Chat files have no direct client access. The chat backend must authorize
-- the sender, draft and conversation before using privileged Storage access.
COMMIT;
