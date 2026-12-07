-- MY CLOUD DRIVE — PostgreSQL Schema Migration (Supabase)
-- Tables: profiles, folders, files, file_shares, starred_items,
--         upload_sessions, storage_usage, activity_logs, user_settings

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. PROFILES
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  avatar_url TEXT,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  storage_quota_bytes BIGINT NOT NULL DEFAULT 107374182400, -- 100 GB
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. FOLDERS
CREATE TABLE IF NOT EXISTS public.folders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  parent_id UUID REFERENCES public.folders(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT DEFAULT '#1D63DC',
  is_trashed BOOLEAN NOT NULL DEFAULT FALSE,
  trashed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_folders_owner_parent ON public.folders(owner_id, parent_id, is_trashed);
CREATE INDEX IF NOT EXISTS idx_folders_trashed ON public.folders(owner_id, is_trashed, trashed_at DESC);

-- 3. FILES
CREATE TABLE IF NOT EXISTS public.files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  folder_id UUID REFERENCES public.folders(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  extension TEXT NOT NULL DEFAULT '',
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  category TEXT NOT NULL DEFAULT 'other' CHECK (category IN ('document', 'image', 'video', 'audio', 'pdf', 'archive', 'other')),
  size_bytes BIGINT NOT NULL CHECK (size_bytes >= 0),
  storage_path TEXT NOT NULL UNIQUE,
  checksum TEXT,
  is_trashed BOOLEAN NOT NULL DEFAULT FALSE,
  trashed_at TIMESTAMPTZ,
  last_accessed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_files_owner_folder ON public.files(owner_id, folder_id, is_trashed);
CREATE INDEX IF NOT EXISTS idx_files_category ON public.files(owner_id, category, is_trashed);
CREATE INDEX IF NOT EXISTS idx_files_updated ON public.files(owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_files_name_search ON public.files USING gin (to_tsvector('english', name));

-- 4. FILE SHARES
CREATE TABLE IF NOT EXISTS public.file_shares (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_type TEXT NOT NULL CHECK (item_type IN ('file', 'folder')),
  file_id UUID REFERENCES public.files(id) ON DELETE CASCADE,
  folder_id UUID REFERENCES public.folders(id) ON DELETE CASCADE,
  owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  shared_with_user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  shared_with_email TEXT,
  permission TEXT NOT NULL DEFAULT 'viewer' CHECK (permission IN ('viewer', 'editor')),
  access_mode TEXT NOT NULL DEFAULT 'restricted' CHECK (access_mode IN ('restricted', 'anyone_with_link')),
  share_token TEXT UNIQUE,
  password_hash TEXT,
  expires_at TIMESTAMPTZ,
  is_revoked BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_file_shares_token ON public.file_shares(share_token) WHERE share_token IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_file_shares_recipient ON public.file_shares(shared_with_user_id, is_revoked);
CREATE INDEX IF NOT EXISTS idx_file_shares_file ON public.file_shares(file_id);

-- 5. STARRED ITEMS
CREATE TABLE IF NOT EXISTS public.starred_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  item_type TEXT NOT NULL CHECK (item_type IN ('file', 'folder')),
  file_id UUID REFERENCES public.files(id) ON DELETE CASCADE,
  folder_id UUID REFERENCES public.folders(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, item_type, file_id, folder_id)
);

CREATE INDEX IF NOT EXISTS idx_starred_user ON public.starred_items(user_id);

-- 6. UPLOAD SESSIONS (TUS Resumable Upload Tracking)
CREATE TABLE IF NOT EXISTS public.upload_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  folder_id UUID REFERENCES public.folders(id) ON DELETE SET NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  total_bytes BIGINT NOT NULL CHECK (total_bytes >= 0),
  uploaded_bytes BIGINT NOT NULL DEFAULT 0 CHECK (uploaded_bytes >= 0),
  storage_path TEXT NOT NULL,
  tus_upload_id TEXT,
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'paused', 'completed', 'failed', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_upload_sessions_user ON public.upload_sessions(user_id, status);

-- 7. STORAGE USAGE (Server-Managed Accounting)
CREATE TABLE IF NOT EXISTS public.storage_usage (
  user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  used_bytes BIGINT NOT NULL DEFAULT 0 CHECK (used_bytes >= 0),
  documents_bytes BIGINT NOT NULL DEFAULT 0,
  images_bytes BIGINT NOT NULL DEFAULT 0,
  videos_bytes BIGINT NOT NULL DEFAULT 0,
  audio_bytes BIGINT NOT NULL DEFAULT 0,
  pdfs_bytes BIGINT NOT NULL DEFAULT 0,
  archives_bytes BIGINT NOT NULL DEFAULT 0,
  other_bytes BIGINT NOT NULL DEFAULT 0,
  file_count INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. ACTIVITY LOGS
CREATE TABLE IF NOT EXISTS public.activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id UUID,
  target_name TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_activity_logs_user ON public.activity_logs(user_id, created_at DESC);

-- 9. USER SETTINGS
CREATE TABLE IF NOT EXISTS public.user_settings (
  user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  default_view TEXT NOT NULL DEFAULT 'grid' CHECK (default_view IN ('grid', 'list')),
  sort_by TEXT NOT NULL DEFAULT 'updated_at',
  sort_order TEXT NOT NULL DEFAULT 'desc' CHECK (sort_order IN ('asc', 'desc')),
  upload_concurrency INTEGER NOT NULL DEFAULT 3 CHECK (upload_concurrency BETWEEN 1 AND 6),
  chunk_size_mb INTEGER NOT NULL DEFAULT 6 CHECK (chunk_size_mb IN (4, 6, 8, 16)),
  notify_on_share BOOLEAN NOT NULL DEFAULT TRUE,
  notify_on_quota_warning BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Automatic updated_at maintenance
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_folders_updated_at ON public.folders;
CREATE TRIGGER trg_folders_updated_at
  BEFORE UPDATE ON public.folders
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_files_updated_at ON public.files;
CREATE TRIGGER trg_files_updated_at
  BEFORE UPDATE ON public.files
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Trigger to automatically create profile, storage_usage, and user_settings on auth signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, role)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
    CASE WHEN (SELECT COUNT(*) FROM public.profiles) = 0 THEN 'admin' ELSE 'user' END
  );
  INSERT INTO public.storage_usage (user_id) VALUES (NEW.id);
  INSERT INTO public.user_settings (user_id) VALUES (NEW.id);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Function to recalculate user storage usage accurately on the server
CREATE OR REPLACE FUNCTION public.recalculate_user_storage(target_user_id UUID)
RETURNS VOID
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.storage_usage (
    user_id, used_bytes, documents_bytes, images_bytes, videos_bytes,
    audio_bytes, pdfs_bytes, archives_bytes, other_bytes, file_count, updated_at
  )
  SELECT
    target_user_id,
    COALESCE(SUM(size_bytes), 0),
    COALESCE(SUM(CASE WHEN category = 'document' THEN size_bytes ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN category = 'image' THEN size_bytes ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN category = 'video' THEN size_bytes ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN category = 'audio' THEN size_bytes ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN category = 'pdf' THEN size_bytes ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN category = 'archive' THEN size_bytes ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN category = 'other' THEN size_bytes ELSE 0 END), 0),
    COUNT(*)::INTEGER,
    NOW()
  FROM public.files
  WHERE owner_id = target_user_id
  ON CONFLICT (user_id) DO UPDATE SET
    used_bytes = EXCLUDED.used_bytes,
    documents_bytes = EXCLUDED.documents_bytes,
    images_bytes = EXCLUDED.images_bytes,
    videos_bytes = EXCLUDED.videos_bytes,
    audio_bytes = EXCLUDED.audio_bytes,
    pdfs_bytes = EXCLUDED.pdfs_bytes,
    archives_bytes = EXCLUDED.archives_bytes,
    other_bytes = EXCLUDED.other_bytes,
    file_count = EXCLUDED.file_count,
    updated_at = NOW();
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
