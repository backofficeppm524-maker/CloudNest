import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';

const DB_PATH = process.env.DB_FILE_PATH
  ? path.resolve(process.cwd(), process.env.DB_FILE_PATH)
  : path.resolve(process.cwd(), 'data', 'myclouddrive.db');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export const DEFAULT_QUOTA_BYTES = Number(
  process.env.DEFAULT_STORAGE_QUOTA_BYTES || 107374182400 // 100 GB
);

export function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS profiles (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      full_name TEXT NOT NULL,
      avatar_url TEXT,
      password_hash TEXT,
      auth_provider TEXT NOT NULL DEFAULT 'local',
      role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
      is_active INTEGER NOT NULL DEFAULT 1,
      storage_quota_bytes INTEGER NOT NULL DEFAULT ${DEFAULT_QUOTA_BYTES},
      reset_token_hash TEXT,
      reset_token_expires_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS folders (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      parent_id TEXT REFERENCES folders(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#1D63DC',
      is_trashed INTEGER NOT NULL DEFAULT 0,
      trashed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_folders_owner_parent ON folders(owner_id, parent_id, is_trashed);

    CREATE TABLE IF NOT EXISTS files (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      extension TEXT NOT NULL DEFAULT '',
      mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
      category TEXT NOT NULL DEFAULT 'other' CHECK (category IN ('document', 'image', 'video', 'audio', 'pdf', 'archive', 'other')),
      size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
      storage_path TEXT NOT NULL UNIQUE,
      checksum TEXT,
      is_trashed INTEGER NOT NULL DEFAULT 0,
      trashed_at TEXT,
      last_accessed_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_files_owner_folder ON files(owner_id, folder_id, is_trashed);
    CREATE INDEX IF NOT EXISTS idx_files_category ON files(owner_id, category, is_trashed);

    CREATE TABLE IF NOT EXISTS file_shares (
      id TEXT PRIMARY KEY,
      item_type TEXT NOT NULL CHECK (item_type IN ('file', 'folder')),
      file_id TEXT REFERENCES files(id) ON DELETE CASCADE,
      folder_id TEXT REFERENCES folders(id) ON DELETE CASCADE,
      owner_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      shared_with_user_id TEXT REFERENCES profiles(id) ON DELETE CASCADE,
      shared_with_email TEXT COLLATE NOCASE,
      permission TEXT NOT NULL DEFAULT 'viewer' CHECK (permission IN ('viewer', 'editor')),
      access_mode TEXT NOT NULL DEFAULT 'restricted' CHECK (access_mode IN ('restricted', 'anyone_with_link')),
      share_token TEXT UNIQUE,
      password_hash TEXT,
      expires_at TEXT,
      is_revoked INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_shares_token ON file_shares(share_token);
    CREATE INDEX IF NOT EXISTS idx_shares_recipient ON file_shares(shared_with_user_id, is_revoked);

    CREATE TABLE IF NOT EXISTS starred_items (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      item_type TEXT NOT NULL CHECK (item_type IN ('file', 'folder')),
      file_id TEXT REFERENCES files(id) ON DELETE CASCADE,
      folder_id TEXT REFERENCES folders(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_starred_unique_file ON starred_items(user_id, file_id) WHERE file_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_starred_unique_folder ON starred_items(user_id, folder_id) WHERE folder_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS upload_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
      total_bytes INTEGER NOT NULL DEFAULT 0,
      uploaded_bytes INTEGER NOT NULL DEFAULT 0,
      storage_path TEXT NOT NULL,
      tus_upload_id TEXT,
      status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'paused', 'completed', 'failed', 'cancelled')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS storage_usage (
      user_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
      used_bytes INTEGER NOT NULL DEFAULT 0,
      documents_bytes INTEGER NOT NULL DEFAULT 0,
      images_bytes INTEGER NOT NULL DEFAULT 0,
      videos_bytes INTEGER NOT NULL DEFAULT 0,
      audio_bytes INTEGER NOT NULL DEFAULT 0,
      pdfs_bytes INTEGER NOT NULL DEFAULT 0,
      archives_bytes INTEGER NOT NULL DEFAULT 0,
      other_bytes INTEGER NOT NULL DEFAULT 0,
      file_count INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS activity_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT,
      target_name TEXT,
      metadata TEXT NOT NULL DEFAULT '{}',
      ip_address TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_activity_user ON activity_logs(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS user_settings (
      user_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
      default_view TEXT NOT NULL DEFAULT 'grid' CHECK (default_view IN ('grid', 'list')),
      sort_by TEXT NOT NULL DEFAULT 'updated_at',
      sort_order TEXT NOT NULL DEFAULT 'desc' CHECK (sort_order IN ('asc', 'desc')),
      upload_concurrency INTEGER NOT NULL DEFAULT 3,
      chunk_size_mb INTEGER NOT NULL DEFAULT 6,
      notify_on_share INTEGER NOT NULL DEFAULT 1,
      notify_on_quota_warning INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  bootstrapEnvAdminIfConfigured();
}

function bootstrapEnvAdminIfConfigured() {
  const adminPassword = process.env.ADMIN_BOOTSTRAP_PASSWORD?.trim();
  if (!adminPassword) return;
  const adminCountRow = db
    .prepare(`SELECT COUNT(*) as cnt FROM profiles WHERE role = 'admin'`)
    .get() as { cnt: number };
  if (adminCountRow && adminCountRow.cnt > 0) return;

  const adminId = crypto.randomUUID();
  const email = (process.env.ADMIN_EMAIL || 'admin@myclouddrive.app').toLowerCase();
  const hash = bcrypt.hashSync(adminPassword, 10);
  db.prepare(
    `INSERT INTO profiles (id, email, full_name, password_hash, role, is_active, storage_quota_bytes)
     VALUES (?, ?, ?, ?, 'admin', 1, ?)`
  ).run(adminId, email, 'Administrator', hash, DEFAULT_QUOTA_BYTES);
  db.prepare(`INSERT INTO storage_usage (user_id) VALUES (?)`).run(adminId);
  db.prepare(`INSERT INTO user_settings (user_id) VALUES (?)`).run(adminId);
}

export function classifyFileCategory(
  fileName: string,
  mimeType: string
): 'document' | 'image' | 'video' | 'audio' | 'pdf' | 'archive' | 'other' {
  const ext = path.extname(fileName).toLowerCase().replace('.', '');
  const mime = (mimeType || '').toLowerCase();

  if (ext === 'pdf' || mime === 'application/pdf') return 'pdf';
  if (
    ['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'bmp', 'avif'].includes(ext) ||
    mime.startsWith('image/')
  ) {
    return 'image';
  }
  if (
    ['mp4', 'webm', 'mov', 'mkv', 'avi'].includes(ext) ||
    mime.startsWith('video/')
  ) {
    return 'video';
  }
  if (
    ['mp3', 'wav', 'ogg', 'flac', 'aac', 'm4a'].includes(ext) ||
    mime.startsWith('audio/')
  ) {
    return 'audio';
  }
  if (['zip', 'rar', '7z', 'tar', 'gz', 'tgz'].includes(ext)) {
    return 'archive';
  }
  if (
    [
      'doc',
      'docx',
      'txt',
      'md',
      'rtf',
      'csv',
      'xlsx',
      'xls',
      'pptx',
      'ppt',
      'json',
      'xml',
    ].includes(ext) ||
    mime.startsWith('text/') ||
    mime.includes('wordprocessingml') ||
    mime.includes('spreadsheetml') ||
    mime.includes('presentationml')
  ) {
    return 'document';
  }
  return 'other';
}

export function recalculateUserStorage(userId: string) {
  const row = db
    .prepare(
      `SELECT
        COALESCE(SUM(size_bytes), 0) AS used_bytes,
        COALESCE(SUM(CASE WHEN category = 'document' THEN size_bytes ELSE 0 END), 0) AS documents_bytes,
        COALESCE(SUM(CASE WHEN category = 'image' THEN size_bytes ELSE 0 END), 0) AS images_bytes,
        COALESCE(SUM(CASE WHEN category = 'video' THEN size_bytes ELSE 0 END), 0) AS videos_bytes,
        COALESCE(SUM(CASE WHEN category = 'audio' THEN size_bytes ELSE 0 END), 0) AS audio_bytes,
        COALESCE(SUM(CASE WHEN category = 'pdf' THEN size_bytes ELSE 0 END), 0) AS pdfs_bytes,
        COALESCE(SUM(CASE WHEN category = 'archive' THEN size_bytes ELSE 0 END), 0) AS archives_bytes,
        COALESCE(SUM(CASE WHEN category = 'other' THEN size_bytes ELSE 0 END), 0) AS other_bytes,
        COUNT(*) AS file_count
       FROM files
       WHERE owner_id = ?`
    )
    .get(userId) as Record<string, number>;

  db.prepare(
    `INSERT INTO storage_usage (
      user_id, used_bytes, documents_bytes, images_bytes, videos_bytes,
      audio_bytes, pdfs_bytes, archives_bytes, other_bytes, file_count, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(user_id) DO UPDATE SET
      used_bytes = excluded.used_bytes,
      documents_bytes = excluded.documents_bytes,
      images_bytes = excluded.images_bytes,
      videos_bytes = excluded.videos_bytes,
      audio_bytes = excluded.audio_bytes,
      pdfs_bytes = excluded.pdfs_bytes,
      archives_bytes = excluded.archives_bytes,
      other_bytes = excluded.other_bytes,
      file_count = excluded.file_count,
      updated_at = datetime('now')`
  ).run(
    userId,
    row.used_bytes || 0,
    row.documents_bytes || 0,
    row.images_bytes || 0,
    row.videos_bytes || 0,
    row.audio_bytes || 0,
    row.pdfs_bytes || 0,
    row.archives_bytes || 0,
    row.other_bytes || 0,
    row.file_count || 0
  );
}

export function logActivity(
  userId: string | null,
  action: string,
  targetType: string,
  targetId: string | null,
  targetName: string | null,
  metadata: Record<string, unknown> = {},
  ipAddress?: string
) {
  db.prepare(
    `INSERT INTO activity_logs (id, user_id, action, target_type, target_id, target_name, metadata, ip_address)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    userId,
    action,
    targetType,
    targetId,
    targetName,
    JSON.stringify(metadata),
    ipAddress || null
  );
}
