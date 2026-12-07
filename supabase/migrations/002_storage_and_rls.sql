-- MY CLOUD DRIVE — Row Level Security & Private Storage Bucket Policies

-- Enable RLS across all tables
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.folders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.file_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.starred_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.upload_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;

-- Helper function to check admin role safely from DB (never client claims)
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin' AND is_active = TRUE
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER;

-- PROFILES policies
DROP POLICY IF EXISTS "Users view own profile or admins view all" ON public.profiles;
CREATE POLICY "Users view own profile or admins view all"
  ON public.profiles FOR SELECT
  USING (id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Users update own non-privileged profile fields" ON public.profiles;
CREATE POLICY "Users update own non-privileged profile fields"
  ON public.profiles FOR UPDATE
  USING (id = auth.uid() OR public.is_admin())
  WITH CHECK (
    (
      id = auth.uid()
      AND role = (SELECT p.role FROM public.profiles p WHERE p.id = auth.uid())
      AND is_active = (SELECT p.is_active FROM public.profiles p WHERE p.id = auth.uid())
      AND storage_quota_bytes = (SELECT p.storage_quota_bytes FROM public.profiles p WHERE p.id = auth.uid())
    )
    OR public.is_admin()
  );

-- FOLDERS policies
DROP POLICY IF EXISTS "Owners and shared recipients read folders" ON public.folders;
CREATE POLICY "Owners and shared recipients read folders"
  ON public.folders FOR SELECT
  USING (
    owner_id = auth.uid()
    OR public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.file_shares s
      WHERE s.folder_id = folders.id
        AND s.shared_with_user_id = auth.uid()
        AND s.is_revoked = FALSE
        AND (s.expires_at IS NULL OR s.expires_at > NOW())
    )
  );

DROP POLICY IF EXISTS "Owners insert folders" ON public.folders;
CREATE POLICY "Owners insert folders"
  ON public.folders FOR INSERT
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS "Owners and editors update folders" ON public.folders;
CREATE POLICY "Owners and editors update folders"
  ON public.folders FOR UPDATE
  USING (
    owner_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.file_shares s
      WHERE s.folder_id = folders.id
        AND s.shared_with_user_id = auth.uid()
        AND s.permission = 'editor'
        AND s.is_revoked = FALSE
        AND (s.expires_at IS NULL OR s.expires_at > NOW())
    )
  )
  WITH CHECK (
    owner_id = (SELECT f.owner_id FROM public.folders f WHERE f.id = folders.id)
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "Owners delete folders" ON public.folders;
CREATE POLICY "Owners delete folders"
  ON public.folders FOR DELETE
  USING (owner_id = auth.uid() OR public.is_admin());

-- FILES policies
DROP POLICY IF EXISTS "Owners and shared recipients read files" ON public.files;
CREATE POLICY "Owners and shared recipients read files"
  ON public.files FOR SELECT
  USING (
    owner_id = auth.uid()
    OR public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.file_shares s
      WHERE (s.file_id = files.id OR (files.folder_id IS NOT NULL AND s.folder_id = files.folder_id))
        AND s.shared_with_user_id = auth.uid()
        AND s.is_revoked = FALSE
        AND (s.expires_at IS NULL OR s.expires_at > NOW())
    )
  );

DROP POLICY IF EXISTS "Owners insert files within active quota" ON public.files;
CREATE POLICY "Owners insert files within active quota"
  ON public.files FOR INSERT
  WITH CHECK (
    owner_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      LEFT JOIN public.storage_usage u ON u.user_id = p.id
      WHERE p.id = auth.uid()
        AND p.is_active = TRUE
        AND COALESCE(u.used_bytes, 0) + size_bytes <= p.storage_quota_bytes
    )
  );

DROP POLICY IF EXISTS "Owners and editors update files" ON public.files;
CREATE POLICY "Owners and editors update files"
  ON public.files FOR UPDATE
  USING (
    owner_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.file_shares s
      WHERE (s.file_id = files.id OR (files.folder_id IS NOT NULL AND s.folder_id = files.folder_id))
        AND s.shared_with_user_id = auth.uid()
        AND s.permission = 'editor'
        AND s.is_revoked = FALSE
        AND (s.expires_at IS NULL OR s.expires_at > NOW())
    )
  )
  WITH CHECK (
    owner_id = (SELECT f.owner_id FROM public.files f WHERE f.id = files.id)
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "Owners delete files" ON public.files;
CREATE POLICY "Owners delete files"
  ON public.files FOR DELETE
  USING (owner_id = auth.uid() OR public.is_admin());

-- FILE SHARES policies
DROP POLICY IF EXISTS "Owners and recipients view shares" ON public.file_shares;
CREATE POLICY "Owners and recipients view shares"
  ON public.file_shares FOR SELECT
  USING (owner_id = auth.uid() OR shared_with_user_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Owners manage shares" ON public.file_shares;
CREATE POLICY "Owners manage shares"
  ON public.file_shares FOR ALL
  USING (owner_id = auth.uid() OR public.is_admin())
  WITH CHECK (owner_id = auth.uid() OR public.is_admin());

-- STARRED ITEMS policies
DROP POLICY IF EXISTS "Users manage own stars" ON public.starred_items;
CREATE POLICY "Users manage own stars"
  ON public.starred_items FOR ALL
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- UPLOAD SESSIONS policies
DROP POLICY IF EXISTS "Users manage own upload sessions" ON public.upload_sessions;
CREATE POLICY "Users manage own upload sessions"
  ON public.upload_sessions FOR ALL
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- STORAGE USAGE policies (read-only for users; mutations server-only)
DROP POLICY IF EXISTS "Users read own storage usage or admin reads all" ON public.storage_usage;
CREATE POLICY "Users read own storage usage or admin reads all"
  ON public.storage_usage FOR SELECT
  USING (user_id = auth.uid() OR public.is_admin());

-- ACTIVITY LOGS policies
DROP POLICY IF EXISTS "Users read own logs or admin reads all" ON public.activity_logs;
CREATE POLICY "Users read own logs or admin reads all"
  ON public.activity_logs FOR SELECT
  USING (user_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Authenticated users insert activity logs" ON public.activity_logs;
CREATE POLICY "Authenticated users insert activity logs"
  ON public.activity_logs FOR INSERT
  WITH CHECK (user_id = auth.uid());

-- USER SETTINGS policies
DROP POLICY IF EXISTS "Users manage own settings" ON public.user_settings;
CREATE POLICY "Users manage own settings"
  ON public.user_settings FOR ALL
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- PRIVATE STORAGE BUCKET SETUP (drive-files)
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('drive-files', 'drive-files', FALSE, 53687091200) -- 50 GB max object per TUS upload
ON CONFLICT (id) DO NOTHING;

-- Storage Object Ownership Policies (path format: {user_id}/{file_uuid}/{filename})
DROP POLICY IF EXISTS "Users upload objects into own prefix" ON storage.objects;
CREATE POLICY "Users upload objects into own prefix"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'drive-files'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "Users read own or shared objects" ON storage.objects;
CREATE POLICY "Users read own or shared objects"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'drive-files'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR public.is_admin()
      OR EXISTS (
        SELECT 1 FROM public.files f
        JOIN public.file_shares s
          ON (s.file_id = f.id OR (f.folder_id IS NOT NULL AND s.folder_id = f.folder_id))
        WHERE f.storage_path = name
          AND s.shared_with_user_id = auth.uid()
          AND s.is_revoked = FALSE
          AND (s.expires_at IS NULL OR s.expires_at > NOW())
      )
    )
  );

DROP POLICY IF EXISTS "Users update/delete own objects" ON storage.objects;
CREATE POLICY "Users update/delete own objects"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'drive-files'
    AND ((storage.foldername(name))[1] = auth.uid()::text OR public.is_admin())
  );
