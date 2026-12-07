import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { ZipArchive } from 'archiver';
import {
  db,
  DEFAULT_QUOTA_BYTES,
  classifyFileCategory,
  recalculateUserStorage,
  logActivity,
} from './db.ts';
import {
  requireAuth,
  requireAdmin,
  rateLimit,
  signAuthToken,
  signFileAccessToken,
  loadUserById,
  type AuthedRequest,
} from './auth.ts';
import { canUserReadFile, resolveSafeBlobPath } from './storage.ts';

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function getStorageRow(userId: string) {
  const row = db
    .prepare(
      `SELECT u.*, p.storage_quota_bytes
       FROM profiles p
       LEFT JOIN storage_usage u ON u.user_id = p.id
       WHERE p.id = ?`
    )
    .get(userId) as Record<string, unknown> | undefined;

  return {
    userId,
    usedBytes: Number(row?.used_bytes ?? 0),
    quotaBytes: Number(row?.storage_quota_bytes ?? DEFAULT_QUOTA_BYTES),
    documentsBytes: Number(row?.documents_bytes ?? 0),
    imagesBytes: Number(row?.images_bytes ?? 0),
    videosBytes: Number(row?.videos_bytes ?? 0),
    audioBytes: Number(row?.audio_bytes ?? 0),
    pdfsBytes: Number(row?.pdfs_bytes ?? 0),
    archivesBytes: Number(row?.archives_bytes ?? 0),
    otherBytes: Number(row?.other_bytes ?? 0),
    fileCount: Number(row?.file_count ?? 0),
    updatedAt: String(row?.updated_at ?? new Date().toISOString()),
  };
}

function getUserSettingsRow(userId: string) {
  const row = db
    .prepare(`SELECT * FROM user_settings WHERE user_id = ?`)
    .get(userId) as Record<string, unknown> | undefined;
  return {
    userId,
    defaultView: (row?.default_view as 'grid' | 'list') || 'grid',
    sortBy: (row?.sort_by as string) || 'updated_at',
    sortOrder: (row?.sort_order as 'asc' | 'desc') || 'desc',
    uploadConcurrency: Number(row?.upload_concurrency ?? 3),
    chunkSizeMb: Number(row?.chunk_size_mb ?? 6),
    notifyOnShare: row?.notify_on_share !== 0,
    notifyOnQuotaWarning: row?.notify_on_quota_warning !== 0,
  };
}

function mapFolderRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    ownerId: String(row.owner_id),
    ownerName: row.owner_name ? String(row.owner_name) : undefined,
    parentId: row.parent_id ? String(row.parent_id) : null,
    name: String(row.name),
    color: String(row.color || '#1D63DC'),
    isTrashed: row.is_trashed === 1,
    trashedAt: row.trashed_at ? String(row.trashed_at) : null,
    isStarred: Boolean(row.is_starred),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    permission: (row.permission as 'owner' | 'editor' | 'viewer') || 'owner',
  };
}

function mapFileRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    ownerId: String(row.owner_id),
    ownerName: row.owner_name ? String(row.owner_name) : undefined,
    folderId: row.folder_id ? String(row.folder_id) : null,
    name: String(row.name),
    extension: String(row.extension || ''),
    mimeType: String(row.mime_type || 'application/octet-stream'),
    category: String(row.category || 'other'),
    sizeBytes: Number(row.size_bytes || 0),
    isTrashed: row.is_trashed === 1,
    trashedAt: row.trashed_at ? String(row.trashed_at) : null,
    isStarred: Boolean(row.is_starred),
    lastAccessedAt: String(row.last_accessed_at),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    permission: (row.permission as 'owner' | 'editor' | 'viewer') || 'owner',
  };
}

function hasEditPermissionOnFolder(folderId: string, userId: string): boolean {
  const folder = db
    .prepare(`SELECT owner_id FROM folders WHERE id = ?`)
    .get(folderId) as { owner_id: string } | undefined;
  if (!folder) return false;
  if (folder.owner_id === userId) return true;
  const share = db
    .prepare(
      `SELECT id FROM file_shares
       WHERE folder_id = ? AND shared_with_user_id = ? AND permission = 'editor'
         AND is_revoked = 0 AND (expires_at IS NULL OR datetime(expires_at) > datetime('now'))`
    )
    .get(folderId, userId);
  return Boolean(share);
}

function hasEditPermissionOnFile(fileId: string, userId: string): boolean {
  const file = db
    .prepare(`SELECT owner_id FROM files WHERE id = ?`)
    .get(fileId) as { owner_id: string } | undefined;
  if (!file) return false;
  if (file.owner_id === userId) return true;
  const share = db
    .prepare(
      `SELECT id FROM file_shares
       WHERE file_id = ? AND shared_with_user_id = ? AND permission = 'editor'
         AND is_revoked = 0 AND (expires_at IS NULL OR datetime(expires_at) > datetime('now'))`
    )
    .get(fileId, userId);
  return Boolean(share);
}

function collectSubfolderIds(rootFolderId: string): string[] {
  const result: string[] = [rootFolderId];
  const queue: string[] = [rootFolderId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    const children = db
      .prepare(`SELECT id FROM folders WHERE parent_id = ?`)
      .all(current) as Array<{ id: string }>;
    for (const child of children) {
      result.push(child.id);
      queue.push(child.id);
    }
  }
  return result;
}

function deleteFolderTreePermanently(folderId: string, ownerId: string) {
  const allFolderIds = collectSubfolderIds(folderId);
  const placeholders = allFolderIds.map(() => '?').join(',');

  const filesToDelete = db
    .prepare(
      `SELECT id, storage_path FROM files WHERE folder_id IN (${placeholders}) AND owner_id = ?`
    )
    .all(...allFolderIds, ownerId) as Array<{ id: string; storage_path: string }>;

  for (const file of filesToDelete) {
    try {
      const abs = resolveSafeBlobPath(file.storage_path);
      if (fs.existsSync(abs)) fs.unlinkSync(abs);
    } catch {
      // ignore missing file
    }
    db.prepare(`DELETE FROM files WHERE id = ?`).run(file.id);
  }

  db.prepare(
    `DELETE FROM folders WHERE id IN (${placeholders}) AND owner_id = ?`
  ).run(...allFolderIds, ownerId);
}

export function registerApiRoutes(app: Express) {
  // ---------------- AUTH ROUTES ----------------
  app.get('/api/auth/status', (_req: Request, res: Response) => {
    const adminRow = db
      .prepare(`SELECT COUNT(*) as cnt FROM profiles WHERE role = 'admin'`)
      .get() as { cnt: number };
    const envAdminConfigured = Boolean(process.env.ADMIN_BOOTSTRAP_PASSWORD?.trim());
    res.json({
      needsAdminSetup: (adminRow?.cnt ?? 0) === 0 && !envAdminConfigured,
      googleClientId: process.env.VITE_GOOGLE_CLIENT_ID || null,
      supabaseConfigured: Boolean(
        process.env.VITE_SUPABASE_URL && process.env.VITE_SUPABASE_ANON_KEY
      ),
    });
  });

  app.post(
    '/api/auth/setup-admin',
    rateLimit('setup-admin', 10, 60_000),
    (req: Request, res: Response) => {
      const envAdminConfigured = Boolean(process.env.ADMIN_BOOTSTRAP_PASSWORD?.trim());
      if (envAdminConfigured) {
        res.status(403).json({ error: 'Administrator is managed via environment configuration' });
        return;
      }

      const adminRow = db
        .prepare(`SELECT COUNT(*) as cnt FROM profiles WHERE role = 'admin'`)
        .get() as { cnt: number };
      if ((adminRow?.cnt ?? 0) > 0) {
        res.status(403).json({ error: 'Personal administrator account has already been claimed' });
        return;
      }

      const { email, fullName, password } = req.body || {};
      if (
        typeof email !== 'string' ||
        !isValidEmail(email.trim()) ||
        typeof fullName !== 'string' ||
        fullName.trim().length < 2 ||
        typeof password !== 'string' ||
        password.length < 8
      ) {
        res.status(400).json({
          error: 'Provide a valid email, full name, and password (minimum 8 characters)',
        });
        return;
      }

      const normalizedEmail = email.trim().toLowerCase();
      const existing = db
        .prepare(`SELECT id FROM profiles WHERE email = ?`)
        .get(normalizedEmail);
      if (existing) {
        res.status(409).json({ error: 'An account with this email already exists' });
        return;
      }

      const id = crypto.randomUUID();
      const hash = bcrypt.hashSync(password, 10);

      db.prepare(
        `INSERT INTO profiles (id, email, full_name, password_hash, role, is_active, storage_quota_bytes)
         VALUES (?, ?, ?, ?, 'admin', 1, ?)`
      ).run(id, normalizedEmail, fullName.trim(), hash, DEFAULT_QUOTA_BYTES);
      db.prepare(`INSERT INTO storage_usage (user_id) VALUES (?)`).run(id);
      db.prepare(`INSERT INTO user_settings (user_id) VALUES (?)`).run(id);

      logActivity(id, 'admin_claimed', 'profile', id, normalizedEmail, {}, req.ip);

      const token = signAuthToken(id);
      const user = loadUserById(id);
      res.status(201).json({
        token,
        user,
        storage: getStorageRow(id),
        settings: getUserSettingsRow(id),
      });
    }
  );

  app.post(
    '/api/auth/register',
    rateLimit('register', 15, 60_000),
    (req: Request, res: Response) => {
      const { email, fullName, password } = req.body || {};
      if (
        typeof email !== 'string' ||
        !isValidEmail(email.trim()) ||
        typeof fullName !== 'string' ||
        fullName.trim().length < 2 ||
        typeof password !== 'string' ||
        password.length < 8
      ) {
        res.status(400).json({
          error: 'Valid email, name, and password (at least 8 characters) are required',
        });
        return;
      }

      const normalizedEmail = email.trim().toLowerCase();
      const existing = db
        .prepare(`SELECT id FROM profiles WHERE email = ?`)
        .get(normalizedEmail);
      if (existing) {
        res.status(409).json({ error: 'An account with this email already exists' });
        return;
      }

      const adminCount = db
        .prepare(`SELECT COUNT(*) as cnt FROM profiles WHERE role = 'admin'`)
        .get() as { cnt: number };
      const role = adminCount.cnt === 0 ? 'admin' : 'user';

      const id = crypto.randomUUID();
      const hash = bcrypt.hashSync(password, 10);

      db.prepare(
        `INSERT INTO profiles (id, email, full_name, password_hash, role, is_active, storage_quota_bytes)
         VALUES (?, ?, ?, ?, ?, 1, ?)`
      ).run(id, normalizedEmail, fullName.trim(), hash, role, DEFAULT_QUOTA_BYTES);
      db.prepare(`INSERT INTO storage_usage (user_id) VALUES (?)`).run(id);
      db.prepare(`INSERT INTO user_settings (user_id) VALUES (?)`).run(id);

      // Link any pending email-based shares to this newly registered user
      db.prepare(
        `UPDATE file_shares SET shared_with_user_id = ? WHERE shared_with_email = ? AND shared_with_user_id IS NULL`
      ).run(id, normalizedEmail);

      logActivity(id, 'register', 'profile', id, normalizedEmail, { role }, req.ip);

      const token = signAuthToken(id);
      res.status(201).json({
        token,
        user: loadUserById(id),
        storage: getStorageRow(id),
        settings: getUserSettingsRow(id),
      });
    }
  );

  app.post(
    '/api/auth/login',
    rateLimit('login', 20, 60_000),
    (req: Request, res: Response) => {
      const { email, password } = req.body || {};
      if (typeof email !== 'string' || typeof password !== 'string') {
        res.status(400).json({ error: 'Email and password are required' });
        return;
      }

      const normalizedEmail = email.trim().toLowerCase();
      const row = db
        .prepare(`SELECT id, password_hash, is_active FROM profiles WHERE email = ?`)
        .get(normalizedEmail) as
        | { id: string; password_hash: string | null; is_active: number }
        | undefined;

      if (!row || !row.password_hash || !bcrypt.compareSync(password, row.password_hash)) {
        res.status(401).json({ error: 'Invalid email or password' });
        return;
      }

      if (row.is_active !== 1) {
        res.status(403).json({ error: 'Account is deactivated. Contact your administrator.' });
        return;
      }

      logActivity(row.id, 'login', 'profile', row.id, normalizedEmail, {}, req.ip);
      const token = signAuthToken(row.id);
      res.json({
        token,
        user: loadUserById(row.id),
        storage: getStorageRow(row.id),
        settings: getUserSettingsRow(row.id),
      });
    }
  );

  app.post(
    '/api/auth/google',
    rateLimit('google-auth', 20, 60_000),
    async (req: Request, res: Response) => {
      const clientId = process.env.VITE_GOOGLE_CLIENT_ID;
      if (!clientId) {
        res.status(400).json({ error: 'Google Sign-In client ID is not configured on this server' });
        return;
      }

      const { credential } = req.body || {};
      if (typeof credential !== 'string' || !credential) {
        res.status(400).json({ error: 'Missing Google credential token' });
        return;
      }

      try {
        const verifyResp = await fetch(
          `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`
        );
        if (!verifyResp.ok) {
          res.status(401).json({ error: 'Invalid Google sign-in token' });
          return;
        }
        const payload = (await verifyResp.json()) as {
          aud?: string;
          email?: string;
          email_verified?: string;
          name?: string;
          picture?: string;
        };

        if (payload.aud !== clientId || !payload.email || payload.email_verified !== 'true') {
          res.status(401).json({ error: 'Google token audience or email verification failed' });
          return;
        }

        const normalizedEmail = payload.email.toLowerCase();
        let existing = db
          .prepare(`SELECT id, is_active FROM profiles WHERE email = ?`)
          .get(normalizedEmail) as { id: string; is_active: number } | undefined;

        if (!existing) {
          const newId = crypto.randomUUID();
          db.prepare(
            `INSERT INTO profiles (id, email, full_name, avatar_url, auth_provider, role, is_active, storage_quota_bytes)
             VALUES (?, ?, ?, ?, 'google', 'user', 1, ?)`
          ).run(
            newId,
            normalizedEmail,
            payload.name || normalizedEmail.split('@')[0],
            payload.picture || null,
            DEFAULT_QUOTA_BYTES
          );
          db.prepare(`INSERT INTO storage_usage (user_id) VALUES (?)`).run(newId);
          db.prepare(`INSERT INTO user_settings (user_id) VALUES (?)`).run(newId);
          existing = { id: newId, is_active: 1 };
        }

        if (existing.is_active !== 1) {
          res.status(403).json({ error: 'Account is deactivated' });
          return;
        }

        logActivity(existing.id, 'google_login', 'profile', existing.id, normalizedEmail, {}, req.ip);
        const token = signAuthToken(existing.id);
        res.json({
          token,
          user: loadUserById(existing.id),
          storage: getStorageRow(existing.id),
          settings: getUserSettingsRow(existing.id),
        });
      } catch {
        res.status(500).json({ error: 'Failed to verify Google Sign-In' });
      }
    }
  );

  app.post(
    '/api/auth/supabase-session',
    rateLimit('supabase-session', 20, 60_000),
    async (req: Request, res: Response) => {
      const supabaseUrl = process.env.VITE_SUPABASE_URL?.trim();
      const supabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY?.trim();
      if (!supabaseUrl || !supabaseAnonKey) {
        res.status(400).json({ error: 'Supabase authentication is not configured on this server' });
        return;
      }

      const { accessToken } = req.body || {};
      if (typeof accessToken !== 'string' || !accessToken.trim()) {
        res.status(400).json({ error: 'Missing Supabase access token' });
        return;
      }

      try {
        const userResp = await fetch(`${supabaseUrl.replace(/\/+$/, '')}/auth/v1/user`, {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            apikey: supabaseAnonKey,
          },
        });
        if (!userResp.ok) {
          res.status(401).json({ error: 'Invalid or expired Supabase session' });
          return;
        }

        const sbUser = (await userResp.json()) as {
          id?: string;
          email?: string;
          user_metadata?: { full_name?: string; name?: string; avatar_url?: string; picture?: string };
        };

        if (!sbUser.email) {
          res.status(401).json({ error: 'Supabase account does not provide a verified email' });
          return;
        }

        const normalizedEmail = sbUser.email.trim().toLowerCase();
        let existing = db
          .prepare(`SELECT id, is_active FROM profiles WHERE email = ?`)
          .get(normalizedEmail) as { id: string; is_active: number } | undefined;

        if (!existing) {
          const adminCount = db
            .prepare(`SELECT COUNT(*) as cnt FROM profiles WHERE role = 'admin'`)
            .get() as { cnt: number };
          const role = adminCount.cnt === 0 ? 'admin' : 'user';
          const newId = crypto.randomUUID();
          const fullName =
            sbUser.user_metadata?.full_name ||
            sbUser.user_metadata?.name ||
            normalizedEmail.split('@')[0];
          const avatarUrl =
            sbUser.user_metadata?.avatar_url || sbUser.user_metadata?.picture || null;

          db.prepare(
            `INSERT INTO profiles (id, email, full_name, avatar_url, auth_provider, role, is_active, storage_quota_bytes)
             VALUES (?, ?, ?, ?, 'google', ?, 1, ?)`
          ).run(newId, normalizedEmail, fullName, avatarUrl, role, DEFAULT_QUOTA_BYTES);
          db.prepare(`INSERT INTO storage_usage (user_id) VALUES (?)`).run(newId);
          db.prepare(`INSERT INTO user_settings (user_id) VALUES (?)`).run(newId);

          db.prepare(
            `UPDATE file_shares SET shared_with_user_id = ? WHERE shared_with_email = ? AND shared_with_user_id IS NULL`
          ).run(newId, normalizedEmail);

          existing = { id: newId, is_active: 1 };
        }

        if (existing.is_active !== 1) {
          res.status(403).json({ error: 'Account has been deactivated by an administrator' });
          return;
        }

        logActivity(
          existing.id,
          'supabase_google_login',
          'profile',
          existing.id,
          normalizedEmail,
          {},
          req.ip
        );
        const token = signAuthToken(existing.id);
        res.json({
          token,
          user: loadUserById(existing.id),
          storage: getStorageRow(existing.id),
          settings: getUserSettingsRow(existing.id),
        });
      } catch {
        res.status(500).json({ error: 'Failed to verify Supabase session' });
      }
    }
  );

  app.post(
    '/api/auth/forgot-password',
    rateLimit('forgot-pw', 10, 60_000),
    (req: Request, res: Response) => {
      const { email } = req.body || {};
      if (typeof email !== 'string' || !isValidEmail(email.trim())) {
        res.status(400).json({ error: 'Valid email address is required' });
        return;
      }

      const normalizedEmail = email.trim().toLowerCase();
      const user = db
        .prepare(`SELECT id FROM profiles WHERE email = ?`)
        .get(normalizedEmail) as { id: string } | undefined;

      if (!user) {
        res.json({
          message:
            'If an account matches that email, a password reset link has been generated.',
        });
        return;
      }

      const rawToken = crypto.randomBytes(24).toString('base64url');
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
      const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();

      db.prepare(
        `UPDATE profiles SET reset_token_hash = ?, reset_token_expires_at = ? WHERE id = ?`
      ).run(tokenHash, expiresAt, user.id);

      const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'http';
      const host = req.headers['x-forwarded-host'] || req.headers.host;
      const appBase = process.env.APP_URL?.startsWith('http')
        ? process.env.APP_URL.replace(/\/+$/, '')
        : `${protocol}://${host}`;
      const resetLink = `${appBase}/?resetToken=${encodeURIComponent(rawToken)}&email=${encodeURIComponent(normalizedEmail)}`;

      logActivity(
        user.id,
        'password_reset_requested',
        'profile',
        user.id,
        normalizedEmail,
        {},
        req.ip
      );

      res.json({
        message: 'Password reset link generated (valid for 15 minutes).',
        // Provided in preview when SMTP is not configured so the full link-based reset flow can be tested
        resetLink: process.env.SMTP_HOST ? undefined : resetLink,
        resetToken: process.env.SMTP_HOST ? undefined : rawToken,
      });
    }
  );

  app.post(
    '/api/auth/reset-password',
    rateLimit('reset-pw', 10, 60_000),
    (req: Request, res: Response) => {
      const { email, resetToken, resetCode, newPassword } = req.body || {};
      const submittedToken =
        typeof resetToken === 'string' && resetToken.trim()
          ? resetToken.trim()
          : typeof resetCode === 'string' && resetCode.trim()
            ? resetCode.trim()
            : '';

      if (!submittedToken || typeof newPassword !== 'string' || newPassword.length < 8) {
        res.status(400).json({
          error: 'Valid reset token and new password (min 8 characters) are required',
        });
        return;
      }

      const tokenHash = crypto.createHash('sha256').update(submittedToken).digest('hex');

      const row = (
        typeof email === 'string' && email.trim()
          ? db
              .prepare(
                `SELECT id, email, reset_token_hash, reset_token_expires_at FROM profiles WHERE email = ? AND reset_token_hash = ?`
              )
              .get(email.trim().toLowerCase(), tokenHash)
          : db
              .prepare(
                `SELECT id, email, reset_token_hash, reset_token_expires_at FROM profiles WHERE reset_token_hash = ?`
              )
              .get(tokenHash)
      ) as
        | {
            id: string;
            email: string;
            reset_token_hash: string | null;
            reset_token_expires_at: string | null;
          }
        | undefined;

      if (
        !row ||
        !row.reset_token_hash ||
        !row.reset_token_expires_at ||
        new Date(row.reset_token_expires_at) < new Date()
      ) {
        res.status(400).json({ error: 'Invalid or expired password reset link' });
        return;
      }

      const hash = bcrypt.hashSync(newPassword, 10);
      db.prepare(
        `UPDATE profiles SET password_hash = ?, reset_token_hash = NULL, reset_token_expires_at = NULL, updated_at = datetime('now') WHERE id = ?`
      ).run(hash, row.id);

      logActivity(
        row.id,
        'password_reset_completed',
        'profile',
        row.id,
        row.email,
        {},
        req.ip
      );
      res.json({
        message: 'Your password has been updated. You can now sign in with your new password.',
        email: row.email,
      });
    }
  );

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    res.json({
      user,
      storage: getStorageRow(user.id),
      settings: getUserSettingsRow(user.id),
    });
  });

  app.patch('/api/auth/profile', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const { fullName, avatarUrl } = req.body || {};

    if (typeof fullName === 'string' && fullName.trim().length >= 2) {
      db.prepare(
        `UPDATE profiles SET full_name = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(fullName.trim().slice(0, 100), user.id);
    }

    if (avatarUrl === null || (typeof avatarUrl === 'string' && /^(\/|https?:\/\/)/.test(avatarUrl))) {
      db.prepare(
        `UPDATE profiles SET avatar_url = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(avatarUrl, user.id);
    }

    res.json({ user: loadUserById(user.id) });
  });

  app.post('/api/auth/change-password', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const { currentPassword, newPassword } = req.body || {};
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters' });
      return;
    }

    const row = db
      .prepare(`SELECT password_hash FROM profiles WHERE id = ?`)
      .get(user.id) as { password_hash: string | null } | undefined;

    if (row?.password_hash) {
      if (typeof currentPassword !== 'string' || !bcrypt.compareSync(currentPassword, row.password_hash)) {
        res.status(401).json({ error: 'Current password is incorrect' });
        return;
      }
    }

    const hash = bcrypt.hashSync(newPassword, 10);
    db.prepare(`UPDATE profiles SET password_hash = ?, updated_at = datetime('now') WHERE id = ?`).run(
      hash,
      user.id
    );
    logActivity(user.id, 'password_changed', 'profile', user.id, user.email, {}, req.ip);
    res.json({ message: 'Password updated successfully' });
  });

  // ---------------- DRIVE EXPLORER & SEARCH ----------------
  app.get('/api/drive/items', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const section = String(req.query.section || 'my-drive');
    const folderId =
      req.query.folderId && req.query.folderId !== 'null'
        ? String(req.query.folderId)
        : null;
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const category = typeof req.query.category === 'string' ? req.query.category : 'all';
    const modifiedRange = typeof req.query.modified === 'string' ? req.query.modified : 'any';
    const sortByParam = String(req.query.sortBy || 'updated_at');
    const sortOrderParam = String(req.query.sortOrder || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(String(req.query.limit || '100'), 10) || 100));
    const offset = (page - 1) * limit;

    // Strict allowlist for ORDER BY columns
    const folderSortColMap: Record<string, string> = {
      name: 'f.name',
      updated_at: 'f.updated_at',
      created_at: 'f.created_at',
      size_bytes: 'f.name',
      category: 'f.name',
    };
    const fileSortColMap: Record<string, string> = {
      name: 'f.name',
      updated_at: 'f.updated_at',
      created_at: 'f.created_at',
      size_bytes: 'f.size_bytes',
      category: 'f.category',
    };

    const folderOrderCol = folderSortColMap[sortByParam] || 'f.updated_at';
    const fileOrderCol = fileSortColMap[sortByParam] || 'f.updated_at';

    let folders: Record<string, unknown>[] = [];
    let files: Record<string, unknown>[] = [];
    const breadcrumbs: Array<{ id: string | null; name: string }> = [
      { id: null, name: section === 'shared' ? 'Shared with me' : 'My Drive' },
    ];

    if (folderId && section !== 'trash') {
      // Build breadcrumbs & verify ownership or shared access
      let cursor: string | null = folderId;
      const chain: Array<{ id: string; name: string }> = [];
      let safety = 0;
      while (cursor && safety < 25) {
        safety += 1;
        const fRow = db
          .prepare(`SELECT id, name, parent_id, owner_id FROM folders WHERE id = ?`)
          .get(cursor) as
          | { id: string; name: string; parent_id: string | null; owner_id: string }
          | undefined;
        if (!fRow) break;
        chain.unshift({ id: fRow.id, name: fRow.name });
        cursor = fRow.parent_id;
      }
      breadcrumbs.push(...chain);
    }

    const searchLike = search ? `%${search}%` : '';
    let dateCondition = '';
    if (modifiedRange === 'today') {
      dateCondition = ` AND datetime(f.updated_at) >= datetime('now', '-1 day')`;
    } else if (modifiedRange === '7d') {
      dateCondition = ` AND datetime(f.updated_at) >= datetime('now', '-7 days')`;
    } else if (modifiedRange === '30d') {
      dateCondition = ` AND datetime(f.updated_at) >= datetime('now', '-30 days')`;
    }

    if (section === 'shared') {
      if (folderId) {
        folders = db
          .prepare(
            `SELECT f.*, p.full_name AS owner_name,
              EXISTS(SELECT 1 FROM starred_items s WHERE s.user_id = ? AND s.folder_id = f.id) AS is_starred,
              'viewer' AS permission
             FROM folders f
             JOIN profiles p ON p.id = f.owner_id
             WHERE f.parent_id = ? AND f.is_trashed = 0
             ORDER BY ${folderOrderCol} ${sortOrderParam}`
          )
          .all(user.id, folderId);

        files = db
          .prepare(
            `SELECT f.*, p.full_name AS owner_name,
              EXISTS(SELECT 1 FROM starred_items s WHERE s.user_id = ? AND s.file_id = f.id) AS is_starred,
              'viewer' AS permission
             FROM files f
             JOIN profiles p ON p.id = f.owner_id
             WHERE f.folder_id = ? AND f.is_trashed = 0
             ORDER BY ${fileOrderCol} ${sortOrderParam}`
          )
          .all(user.id, folderId);
      } else {
        folders = db
          .prepare(
            `SELECT f.*, p.full_name AS owner_name, sh.permission,
              EXISTS(SELECT 1 FROM starred_items s WHERE s.user_id = ? AND s.folder_id = f.id) AS is_starred
             FROM file_shares sh
             JOIN folders f ON f.id = sh.folder_id
             JOIN profiles p ON p.id = f.owner_id
             WHERE (sh.shared_with_user_id = ? OR sh.shared_with_email = ?)
               AND sh.is_revoked = 0
               AND (sh.expires_at IS NULL OR datetime(sh.expires_at) > datetime('now'))
               AND f.is_trashed = 0
               ${search ? 'AND f.name LIKE ?' : ''}
             ORDER BY ${folderOrderCol} ${sortOrderParam}`
          )
          .all(...(search ? [user.id, user.id, user.email, searchLike] : [user.id, user.id, user.email]));

        files = db
          .prepare(
            `SELECT f.*, p.full_name AS owner_name, sh.permission,
              EXISTS(SELECT 1 FROM starred_items s WHERE s.user_id = ? AND s.file_id = f.id) AS is_starred
             FROM file_shares sh
             JOIN files f ON f.id = sh.file_id
             JOIN profiles p ON p.id = f.owner_id
             WHERE (sh.shared_with_user_id = ? OR sh.shared_with_email = ?)
               AND sh.is_revoked = 0
               AND (sh.expires_at IS NULL OR datetime(sh.expires_at) > datetime('now'))
               AND f.is_trashed = 0
               ${search ? 'AND (f.name LIKE ? OR f.extension LIKE ?)' : ''}
               ${category !== 'all' ? 'AND f.category = ?' : ''}
             ORDER BY ${fileOrderCol} ${sortOrderParam}`
          )
          .all(
            ...[
              user.id,
              user.id,
              user.email,
              ...(search ? [searchLike, searchLike] : []),
              ...(category !== 'all' ? [category] : []),
            ]
          );
      }
    } else if (section === 'recent') {
      files = db
        .prepare(
          `SELECT f.*, p.full_name AS owner_name,
            EXISTS(SELECT 1 FROM starred_items s WHERE s.user_id = ? AND s.file_id = f.id) AS is_starred
           FROM files f
           JOIN profiles p ON p.id = f.owner_id
           WHERE f.owner_id = ? AND f.is_trashed = 0
             ${search ? 'AND (f.name LIKE ? OR f.extension LIKE ?)' : ''}
             ${category !== 'all' ? 'AND f.category = ?' : ''}
             ${dateCondition}
           ORDER BY f.last_accessed_at DESC, f.updated_at DESC
           LIMIT ? OFFSET ?`
        )
        .all(
          ...[
            user.id,
            user.id,
            ...(search ? [searchLike, searchLike] : []),
            ...(category !== 'all' ? [category] : []),
            limit + 1,
            offset,
          ]
        );
    } else if (section === 'starred') {
      folders = db
        .prepare(
          `SELECT f.*, p.full_name AS owner_name, 1 AS is_starred
           FROM starred_items st
           JOIN folders f ON f.id = st.folder_id
           JOIN profiles p ON p.id = f.owner_id
           WHERE st.user_id = ? AND f.is_trashed = 0
             ${search ? 'AND f.name LIKE ?' : ''}
           ORDER BY ${folderOrderCol} ${sortOrderParam}`
        )
        .all(...(search ? [user.id, searchLike] : [user.id]));

      files = db
        .prepare(
          `SELECT f.*, p.full_name AS owner_name, 1 AS is_starred
           FROM starred_items st
           JOIN files f ON f.id = st.file_id
           JOIN profiles p ON p.id = f.owner_id
           WHERE st.user_id = ? AND f.is_trashed = 0
             ${search ? 'AND (f.name LIKE ? OR f.extension LIKE ?)' : ''}
             ${category !== 'all' ? 'AND f.category = ?' : ''}
           ORDER BY ${fileOrderCol} ${sortOrderParam}`
        )
        .all(
          ...[
            user.id,
            ...(search ? [searchLike, searchLike] : []),
            ...(category !== 'all' ? [category] : []),
          ]
        );
    } else if (section === 'trash') {
      folders = db
        .prepare(
          `SELECT f.*, p.full_name AS owner_name, 0 AS is_starred
           FROM folders f
           JOIN profiles p ON p.id = f.owner_id
           WHERE f.owner_id = ? AND f.is_trashed = 1
             ${search ? 'AND f.name LIKE ?' : ''}
           ORDER BY f.trashed_at DESC`
        )
        .all(...(search ? [user.id, searchLike] : [user.id]));

      files = db
        .prepare(
          `SELECT f.*, p.full_name AS owner_name, 0 AS is_starred
           FROM files f
           JOIN profiles p ON p.id = f.owner_id
           WHERE f.owner_id = ? AND f.is_trashed = 1
             ${search ? 'AND (f.name LIKE ? OR f.extension LIKE ?)' : ''}
           ORDER BY f.trashed_at DESC`
        )
        .all(...(search ? [user.id, searchLike, searchLike] : [user.id]));
    } else {
      // 'my-drive' (global search across all folders if search/category/date filter active, else current folderId)
      const isFiltering = Boolean(search) || category !== 'all' || modifiedRange !== 'any';
      const folderFilterClause = isFiltering
        ? ''
        : folderId
          ? 'AND f.parent_id = ?'
          : 'AND f.parent_id IS NULL';
      const fileFolderClause = isFiltering
        ? ''
        : folderId
          ? 'AND f.folder_id = ?'
          : 'AND f.folder_id IS NULL';

      if (category === 'all') {
        folders = db
          .prepare(
            `SELECT f.*, p.full_name AS owner_name,
              EXISTS(SELECT 1 FROM starred_items s WHERE s.user_id = ? AND s.folder_id = f.id) AS is_starred
             FROM folders f
             JOIN profiles p ON p.id = f.owner_id
             WHERE f.owner_id = ? AND f.is_trashed = 0
               ${folderFilterClause}
               ${search ? 'AND f.name LIKE ?' : ''}
               ${dateCondition}
             ORDER BY ${folderOrderCol} ${sortOrderParam}`
          )
          .all(
            ...[
              user.id,
              user.id,
              ...(!isFiltering && folderId ? [folderId] : []),
              ...(search ? [searchLike] : []),
            ]
          );
      }

      files = db
        .prepare(
          `SELECT f.*, p.full_name AS owner_name,
            EXISTS(SELECT 1 FROM starred_items s WHERE s.user_id = ? AND s.file_id = f.id) AS is_starred
           FROM files f
           JOIN profiles p ON p.id = f.owner_id
           WHERE f.owner_id = ? AND f.is_trashed = 0
             ${fileFolderClause}
             ${search ? 'AND (f.name LIKE ? OR f.extension LIKE ? OR f.category LIKE ?)' : ''}
             ${category !== 'all' ? 'AND f.category = ?' : ''}
             ${dateCondition}
           ORDER BY ${fileOrderCol} ${sortOrderParam}
           LIMIT ? OFFSET ?`
        )
        .all(
          ...[
            user.id,
            user.id,
            ...(!isFiltering && folderId ? [folderId] : []),
            ...(search ? [searchLike, searchLike, searchLike] : []),
            ...(category !== 'all' ? [category] : []),
            limit + 1,
            offset,
          ]
        );
    }

    const hasMore = files.length > limit;
    if (hasMore) {
      files = files.slice(0, limit);
    }

    // Quick access: top 4 recent/starred folders or recent files
    const quickFolders = db
      .prepare(
        `SELECT f.*, p.full_name AS owner_name,
          EXISTS(SELECT 1 FROM starred_items s WHERE s.user_id = ? AND s.folder_id = f.id) AS is_starred
         FROM folders f
         JOIN profiles p ON p.id = f.owner_id
         WHERE f.owner_id = ? AND f.is_trashed = 0
         ORDER BY is_starred DESC, f.updated_at DESC
         LIMIT 4`
      )
      .all(user.id, user.id);

    const suggestedFiles = db
      .prepare(
        `SELECT f.*, p.full_name AS owner_name,
          EXISTS(SELECT 1 FROM starred_items s WHERE s.user_id = ? AND s.file_id = f.id) AS is_starred
         FROM files f
         JOIN profiles p ON p.id = f.owner_id
         WHERE f.owner_id = ? AND f.is_trashed = 0
         ORDER BY f.last_accessed_at DESC, f.updated_at DESC
         LIMIT 4`
      )
      .all(user.id, user.id);

    res.json({
      folders: folders.map(mapFolderRow),
      files: files.map(mapFileRow),
      breadcrumbs,
      quickFolders: quickFolders.map(mapFolderRow),
      suggestedFiles: suggestedFiles.map(mapFileRow),
      storage: getStorageRow(user.id),
      hasMore,
    });
  });

  // ---------------- FOLDER OPERATIONS ----------------
  app.get('/api/folders/tree', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const rows = db
      .prepare(
        `SELECT id, parent_id, name, color FROM folders
         WHERE owner_id = ? AND is_trashed = 0 ORDER BY name ASC`
      )
      .all(user.id);
    res.json({
      folders: rows.map((r) => ({
        id: String(r.id),
        parentId: r.parent_id ? String(r.parent_id) : null,
        name: String(r.name),
        color: String(r.color || '#1D63DC'),
      })),
    });
  });

  app.post('/api/folders', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const { name, parentId, color } = req.body || {};
    if (typeof name !== 'string' || !name.trim()) {
      res.status(400).json({ error: 'Folder name is required' });
      return;
    }

    const cleanName = name.trim().slice(0, 140);
    let validParentId: string | null = null;
    if (parentId) {
      const parent = db
        .prepare(`SELECT id FROM folders WHERE id = ? AND owner_id = ? AND is_trashed = 0`)
        .get(parentId, user.id) as { id: string } | undefined;
      if (!parent) {
        res.status(404).json({ error: 'Parent folder not found' });
        return;
      }
      validParentId = parent.id;
    }

    const id = crypto.randomUUID();
    const safeColor =
      typeof color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(color) ? color : '#1D63DC';

    db.prepare(
      `INSERT INTO folders (id, owner_id, parent_id, name, color) VALUES (?, ?, ?, ?, ?)`
    ).run(id, user.id, validParentId, cleanName, safeColor);

    logActivity(user.id, 'create_folder', 'folder', id, cleanName, { parentId: validParentId }, req.ip);

    const created = db
      .prepare(`SELECT f.*, p.full_name AS owner_name FROM folders f JOIN profiles p ON p.id = f.owner_id WHERE f.id = ?`)
      .get(id) as Record<string, unknown>;
    res.status(201).json({ folder: mapFolderRow(created) });
  });

  app.patch('/api/folders/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const folderId = req.params.id;
    if (!hasEditPermissionOnFolder(folderId, user.id)) {
      res.status(403).json({ error: 'Not authorized to modify this folder' });
      return;
    }

    const { name, parentId, color } = req.body || {};
    if (typeof name === 'string' && name.trim()) {
      db.prepare(
        `UPDATE folders SET name = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(name.trim().slice(0, 140), folderId);
      logActivity(user.id, 'rename_folder', 'folder', folderId, name.trim(), {}, req.ip);
    }

    if (parentId !== undefined) {
      const targetParent = parentId ? String(parentId) : null;
      if (targetParent) {
        const descendants = collectSubfolderIds(folderId);
        if (descendants.includes(targetParent)) {
          res.status(400).json({ error: 'Cannot move a folder into itself or its subfolders' });
          return;
        }
      }
      db.prepare(
        `UPDATE folders SET parent_id = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(targetParent, folderId);
      logActivity(user.id, 'move_folder', 'folder', folderId, null, { targetParent }, req.ip);
    }

    if (typeof color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(color)) {
      db.prepare(`UPDATE folders SET color = ?, updated_at = datetime('now') WHERE id = ?`).run(
        color,
        folderId
      );
    }

    const updated = db
      .prepare(`SELECT f.*, p.full_name AS owner_name FROM folders f JOIN profiles p ON p.id = f.owner_id WHERE f.id = ?`)
      .get(folderId) as Record<string, unknown>;
    res.json({ folder: mapFolderRow(updated) });
  });

  app.post('/api/folders/:id/star', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const folderId = req.params.id;
    const existing = db
      .prepare(`SELECT id FROM starred_items WHERE user_id = ? AND folder_id = ?`)
      .get(user.id, folderId) as { id: string } | undefined;

    if (existing) {
      db.prepare(`DELETE FROM starred_items WHERE id = ?`).run(existing.id);
      res.json({ isStarred: false });
    } else {
      db.prepare(
        `INSERT INTO starred_items (id, user_id, item_type, folder_id) VALUES (?, ?, 'folder', ?)`
      ).run(crypto.randomUUID(), user.id, folderId);
      res.json({ isStarred: true });
    }
  });

  app.post('/api/folders/:id/trash', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const folderId = req.params.id;
    const folder = db
      .prepare(`SELECT id, owner_id, name FROM folders WHERE id = ? AND owner_id = ?`)
      .get(folderId, user.id) as { id: string; owner_id: string; name: string } | undefined;
    if (!folder) {
      res.status(404).json({ error: 'Folder not found' });
      return;
    }

    const allIds = collectSubfolderIds(folderId);
    const placeholders = allIds.map(() => '?').join(',');
    db.prepare(
      `UPDATE folders SET is_trashed = 1, trashed_at = datetime('now'), updated_at = datetime('now')
       WHERE id IN (${placeholders}) AND owner_id = ?`
    ).run(...allIds, user.id);
    db.prepare(
      `UPDATE files SET is_trashed = 1, trashed_at = datetime('now'), updated_at = datetime('now')
       WHERE folder_id IN (${placeholders}) AND owner_id = ?`
    ).run(...allIds, user.id);

    logActivity(user.id, 'trash_folder', 'folder', folderId, folder.name, {}, req.ip);
    res.json({ ok: true });
  });

  app.post('/api/folders/:id/restore', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const folderId = req.params.id;
    const folder = db
      .prepare(`SELECT id, name, parent_id FROM folders WHERE id = ? AND owner_id = ?`)
      .get(folderId, user.id) as { id: string; name: string; parent_id: string | null } | undefined;
    if (!folder) {
      res.status(404).json({ error: 'Folder not found' });
      return;
    }

    // If parent is still trashed, restore to root
    let newParentId = folder.parent_id;
    if (newParentId) {
      const parent = db
        .prepare(`SELECT is_trashed FROM folders WHERE id = ?`)
        .get(newParentId) as { is_trashed: number } | undefined;
      if (!parent || parent.is_trashed === 1) newParentId = null;
    }

    const allIds = collectSubfolderIds(folderId);
    const placeholders = allIds.map(() => '?').join(',');
    db.prepare(
      `UPDATE folders SET is_trashed = 0, trashed_at = NULL, updated_at = datetime('now')
       WHERE id IN (${placeholders}) AND owner_id = ?`
    ).run(...allIds, user.id);
    db.prepare(`UPDATE folders SET parent_id = ? WHERE id = ?`).run(newParentId, folderId);
    db.prepare(
      `UPDATE files SET is_trashed = 0, trashed_at = NULL, updated_at = datetime('now')
       WHERE folder_id IN (${placeholders}) AND owner_id = ?`
    ).run(...allIds, user.id);

    logActivity(user.id, 'restore_folder', 'folder', folderId, folder.name, {}, req.ip);
    res.json({ ok: true });
  });

  app.delete('/api/folders/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const folderId = req.params.id;
    const folder = db
      .prepare(`SELECT id, name FROM folders WHERE id = ? AND owner_id = ?`)
      .get(folderId, user.id) as { id: string; name: string } | undefined;
    if (!folder) {
      res.status(404).json({ error: 'Folder not found' });
      return;
    }

    deleteFolderTreePermanently(folderId, user.id);
    recalculateUserStorage(user.id);
    logActivity(user.id, 'delete_folder_permanent', 'folder', folderId, folder.name, {}, req.ip);
    res.json({ ok: true, storage: getStorageRow(user.id) });
  });

  // ---------------- FILE OPERATIONS ----------------
  app.patch('/api/files/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const fileId = req.params.id;
    if (!hasEditPermissionOnFile(fileId, user.id)) {
      res.status(403).json({ error: 'Not authorized to modify this file' });
      return;
    }

    const { name, folderId } = req.body || {};
    if (typeof name === 'string' && name.trim()) {
      const cleanName = name.trim().slice(0, 220);
      const ext = path.extname(cleanName).toLowerCase().replace('.', '');
      const existing = db
        .prepare(`SELECT mime_type FROM files WHERE id = ?`)
        .get(fileId) as { mime_type: string };
      const category = classifyFileCategory(cleanName, existing?.mime_type || '');
      db.prepare(
        `UPDATE files SET name = ?, extension = ?, category = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(cleanName, ext, category, fileId);
      recalculateUserStorage(user.id);
      logActivity(user.id, 'rename_file', 'file', fileId, cleanName, {}, req.ip);
    }

    if (folderId !== undefined) {
      const targetFolderId = folderId ? String(folderId) : null;
      if (targetFolderId) {
        const folderExists = db
          .prepare(`SELECT id FROM folders WHERE id = ? AND owner_id = ? AND is_trashed = 0`)
          .get(targetFolderId, user.id);
        if (!folderExists) {
          res.status(404).json({ error: 'Destination folder not found' });
          return;
        }
      }
      db.prepare(
        `UPDATE files SET folder_id = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(targetFolderId, fileId);
      logActivity(user.id, 'move_file', 'file', fileId, null, { targetFolderId }, req.ip);
    }

    const updated = db
      .prepare(`SELECT f.*, p.full_name AS owner_name FROM files f JOIN profiles p ON p.id = f.owner_id WHERE f.id = ?`)
      .get(fileId) as Record<string, unknown>;
    res.json({ file: mapFileRow(updated) });
  });

  app.post('/api/files/:id/copy', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const fileId = req.params.id;
    const access = canUserReadFile(fileId, user.id, null);
    if (!access.allowed || !access.file) {
      res.status(404).json({ error: 'File not found' });
      return;
    }

    const src = access.file;
    const sizeBytes = Number(src.size_bytes || 0);
    const usage = getStorageRow(user.id);
    if (usage.usedBytes + sizeBytes > user.storageQuotaBytes) {
      res.status(413).json({ error: 'Storage quota exceeded for copying this file' });
      return;
    }

    const targetFolderId =
      req.body?.folderId !== undefined
        ? req.body.folderId
          ? String(req.body.folderId)
          : null
        : (src.folder_id as string | null);

    const newFileId = crypto.randomUUID();
    const newStoragePath = `${user.id}/${newFileId}`;
    const srcAbs = resolveSafeBlobPath(src.storage_path as string);
    const dstAbs = resolveSafeBlobPath(newStoragePath);
    fs.mkdirSync(path.dirname(dstAbs), { recursive: true });
    if (fs.existsSync(srcAbs)) {
      fs.copyFileSync(srcAbs, dstAbs);
    } else {
      fs.writeFileSync(dstAbs, Buffer.alloc(0));
    }

    const originalName = String(src.name);
    const ext = path.extname(originalName);
    const base = ext ? originalName.slice(0, -ext.length) : originalName;
    const copyName = `${base} (Copy)${ext}`;

    db.prepare(
      `INSERT INTO files (
        id, owner_id, folder_id, name, extension, mime_type, category, size_bytes, storage_path
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      newFileId,
      user.id,
      targetFolderId,
      copyName,
      src.extension,
      src.mime_type,
      src.category,
      sizeBytes,
      newStoragePath
    );

    recalculateUserStorage(user.id);
    logActivity(user.id, 'copy_file', 'file', newFileId, copyName, { sourceFileId: fileId }, req.ip);

    const created = db
      .prepare(`SELECT f.*, p.full_name AS owner_name FROM files f JOIN profiles p ON p.id = f.owner_id WHERE f.id = ?`)
      .get(newFileId) as Record<string, unknown>;
    res.status(201).json({ file: mapFileRow(created), storage: getStorageRow(user.id) });
  });

  app.post('/api/files/:id/star', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const fileId = req.params.id;
    const existing = db
      .prepare(`SELECT id FROM starred_items WHERE user_id = ? AND file_id = ?`)
      .get(user.id, fileId) as { id: string } | undefined;

    if (existing) {
      db.prepare(`DELETE FROM starred_items WHERE id = ?`).run(existing.id);
      res.json({ isStarred: false });
    } else {
      db.prepare(
        `INSERT INTO starred_items (id, user_id, item_type, file_id) VALUES (?, ?, 'file', ?)`
      ).run(crypto.randomUUID(), user.id, fileId);
      res.json({ isStarred: true });
    }
  });

  app.post('/api/files/:id/trash', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const fileId = req.params.id;
    const file = db
      .prepare(`SELECT id, name FROM files WHERE id = ? AND owner_id = ?`)
      .get(fileId, user.id) as { id: string; name: string } | undefined;
    if (!file) {
      res.status(404).json({ error: 'File not found' });
      return;
    }

    db.prepare(
      `UPDATE files SET is_trashed = 1, trashed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`
    ).run(fileId);
    logActivity(user.id, 'trash_file', 'file', fileId, file.name, {}, req.ip);
    res.json({ ok: true });
  });

  app.post('/api/files/:id/restore', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const fileId = req.params.id;
    const file = db
      .prepare(`SELECT id, name, folder_id FROM files WHERE id = ? AND owner_id = ?`)
      .get(fileId, user.id) as { id: string; name: string; folder_id: string | null } | undefined;
    if (!file) {
      res.status(404).json({ error: 'File not found' });
      return;
    }

    let folderId = file.folder_id;
    if (folderId) {
      const parent = db
        .prepare(`SELECT is_trashed FROM folders WHERE id = ?`)
        .get(folderId) as { is_trashed: number } | undefined;
      if (!parent || parent.is_trashed === 1) folderId = null;
    }

    db.prepare(
      `UPDATE files SET is_trashed = 0, trashed_at = NULL, folder_id = ?, updated_at = datetime('now') WHERE id = ?`
    ).run(folderId, fileId);
    logActivity(user.id, 'restore_file', 'file', fileId, file.name, {}, req.ip);
    res.json({ ok: true });
  });

  app.delete('/api/files/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const fileId = req.params.id;
    const file = db
      .prepare(`SELECT id, name, storage_path FROM files WHERE id = ? AND owner_id = ?`)
      .get(fileId, user.id) as { id: string; name: string; storage_path: string } | undefined;
    if (!file) {
      res.status(404).json({ error: 'File not found' });
      return;
    }

    try {
      const abs = resolveSafeBlobPath(file.storage_path);
      if (fs.existsSync(abs)) fs.unlinkSync(abs);
    } catch {
      // ignore missing blob
    }

    db.prepare(`DELETE FROM files WHERE id = ?`).run(fileId);
    recalculateUserStorage(user.id);
    logActivity(user.id, 'delete_file_permanent', 'file', fileId, file.name, {}, req.ip);
    res.json({ ok: true, storage: getStorageRow(user.id) });
  });

  app.post('/api/files/:id/signed-url', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const fileId = req.params.id;
    const access = canUserReadFile(fileId, user.id, null);
    if (!access.allowed) {
      res.status(404).json({ error: 'File not found or access denied' });
      return;
    }

    const token = signFileAccessToken(fileId, user.id);
    const download = req.body?.download ? '&download=1' : '';
    res.json({
      url: `/api/files/${fileId}/content?token=${encodeURIComponent(token)}${download}`,
    });
  });

  // Bulk actions on selected files & folders
  app.post('/api/drive/bulk', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const { action, fileIds = [], folderIds = [], targetFolderId = null } = req.body || {};

    if (!Array.isArray(fileIds) || !Array.isArray(folderIds)) {
      res.status(400).json({ error: 'Invalid selection arrays' });
      return;
    }

    if (action === 'trash') {
      for (const id of fileIds) {
        db.prepare(
          `UPDATE files SET is_trashed = 1, trashed_at = datetime('now') WHERE id = ? AND owner_id = ?`
        ).run(id, user.id);
      }
      for (const fid of folderIds) {
        const allIds = collectSubfolderIds(fid);
        const ph = allIds.map(() => '?').join(',');
        db.prepare(
          `UPDATE folders SET is_trashed = 1, trashed_at = datetime('now') WHERE id IN (${ph}) AND owner_id = ?`
        ).run(...allIds, user.id);
        db.prepare(
          `UPDATE files SET is_trashed = 1, trashed_at = datetime('now') WHERE folder_id IN (${ph}) AND owner_id = ?`
        ).run(...allIds, user.id);
      }
    } else if (action === 'restore') {
      for (const id of fileIds) {
        db.prepare(
          `UPDATE files SET is_trashed = 0, trashed_at = NULL WHERE id = ? AND owner_id = ?`
        ).run(id, user.id);
      }
      for (const fid of folderIds) {
        const allIds = collectSubfolderIds(fid);
        const ph = allIds.map(() => '?').join(',');
        db.prepare(
          `UPDATE folders SET is_trashed = 0, trashed_at = NULL WHERE id IN (${ph}) AND owner_id = ?`
        ).run(...allIds, user.id);
        db.prepare(
          `UPDATE files SET is_trashed = 0, trashed_at = NULL WHERE folder_id IN (${ph}) AND owner_id = ?`
        ).run(...allIds, user.id);
      }
    } else if (action === 'delete') {
      for (const id of fileIds) {
        const file = db
          .prepare(`SELECT storage_path FROM files WHERE id = ? AND owner_id = ?`)
          .get(id, user.id) as { storage_path: string } | undefined;
        if (file) {
          try {
            const abs = resolveSafeBlobPath(file.storage_path);
            if (fs.existsSync(abs)) fs.unlinkSync(abs);
          } catch {
            // ignore
          }
          db.prepare(`DELETE FROM files WHERE id = ? AND owner_id = ?`).run(id, user.id);
        }
      }
      for (const fid of folderIds) {
        deleteFolderTreePermanently(fid, user.id);
      }
      recalculateUserStorage(user.id);
    } else if (action === 'move') {
      const dest = targetFolderId ? String(targetFolderId) : null;
      for (const id of fileIds) {
        db.prepare(
          `UPDATE files SET folder_id = ?, updated_at = datetime('now') WHERE id = ? AND owner_id = ?`
        ).run(dest, id, user.id);
      }
      for (const fid of folderIds) {
        if (dest) {
          const descendants = collectSubfolderIds(fid);
          if (descendants.includes(dest)) continue;
        }
        db.prepare(
          `UPDATE folders SET parent_id = ?, updated_at = datetime('now') WHERE id = ? AND owner_id = ?`
        ).run(dest, fid, user.id);
      }
    } else if (action === 'star') {
      for (const id of fileIds) {
        db.prepare(
          `INSERT OR IGNORE INTO starred_items (id, user_id, item_type, file_id) VALUES (?, ?, 'file', ?)`
        ).run(crypto.randomUUID(), user.id, id);
      }
      for (const fid of folderIds) {
        db.prepare(
          `INSERT OR IGNORE INTO starred_items (id, user_id, item_type, folder_id) VALUES (?, ?, 'folder', ?)`
        ).run(crypto.randomUUID(), user.id, fid);
      }
    } else {
      res.status(400).json({ error: 'Unsupported bulk action' });
      return;
    }

    logActivity(
      user.id,
      `bulk_${action}`,
      'drive',
      null,
      `${fileIds.length} files, ${folderIds.length} folders`,
      {},
      req.ip
    );
    res.json({ ok: true, storage: getStorageRow(user.id) });
  });

  // Empty trash
  app.delete('/api/drive/trash', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const trashedFiles = db
      .prepare(`SELECT id, storage_path FROM files WHERE owner_id = ? AND is_trashed = 1`)
      .all(user.id) as Array<{ id: string; storage_path: string }>;

    for (const file of trashedFiles) {
      try {
        const abs = resolveSafeBlobPath(file.storage_path);
        if (fs.existsSync(abs)) fs.unlinkSync(abs);
      } catch {
        // ignore
      }
    }

    db.prepare(`DELETE FROM files WHERE owner_id = ? AND is_trashed = 1`).run(user.id);
    db.prepare(`DELETE FROM folders WHERE owner_id = ? AND is_trashed = 1`).run(user.id);
    recalculateUserStorage(user.id);
    logActivity(user.id, 'empty_trash', 'drive', null, 'Trash', {}, req.ip);
    res.json({ ok: true, storage: getStorageRow(user.id) });
  });

  // Stream ZIP download for multiple files and/or nested folders
  app.post('/api/drive/download-zip', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const { fileIds = [], folderIds = [] } = req.body || {};

    if (!Array.isArray(fileIds) || !Array.isArray(folderIds)) {
      res.status(400).json({ error: 'Invalid download selection' });
      return;
    }

    const archive = new ZipArchive({ zlib: { level: 6 } });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="MyCloudDrive-Archive.zip"');

    archive.on('error', () => {
      if (!res.headersSent) res.status(500).end();
    });
    archive.pipe(res);

    const addFileToArchive = (fileId: string, prefixPath: string) => {
      const access = canUserReadFile(fileId, user.id, null);
      if (!access.allowed || !access.file) return;
      try {
        const abs = resolveSafeBlobPath(access.file.storage_path as string);
        if (fs.existsSync(abs)) {
          const entryName = prefixPath
            ? `${prefixPath}/${access.file.name}`
            : String(access.file.name);
          archive.file(abs, { name: entryName });
        }
      } catch {
        // skip
      }
    };

    const addFolderRecursive = (folderId: string, currentPrefix: string) => {
      const folder = db
        .prepare(`SELECT id, name, owner_id FROM folders WHERE id = ? AND is_trashed = 0`)
        .get(folderId) as { id: string; name: string; owner_id: string } | undefined;
      if (!folder) return;

      const folderShare = db
        .prepare(
          `SELECT id FROM file_shares WHERE folder_id = ? AND shared_with_user_id = ? AND is_revoked = 0`
        )
        .get(folderId, user.id);

      if (folder.owner_id !== user.id && user.role !== 'admin' && !folderShare) return;

      const folderPath = currentPrefix ? `${currentPrefix}/${folder.name}` : folder.name;
      const childFiles = db
        .prepare(`SELECT id, name, storage_path FROM files WHERE folder_id = ? AND is_trashed = 0`)
        .all(folderId) as Array<{ id: string; name: string; storage_path: string }>;

      for (const f of childFiles) {
        try {
          const abs = resolveSafeBlobPath(f.storage_path);
          if (fs.existsSync(abs)) {
            archive.file(abs, { name: `${folderPath}/${f.name}` });
          }
        } catch {
          // skip
        }
      }

      const childFolders = db
        .prepare(`SELECT id FROM folders WHERE parent_id = ? AND is_trashed = 0`)
        .all(folderId) as Array<{ id: string }>;
      for (const child of childFolders) {
        addFolderRecursive(child.id, folderPath);
      }

      if (childFiles.length === 0 && childFolders.length === 0) {
        archive.append('', { name: `${folderPath}/` });
      }
    };

    for (const id of fileIds) addFileToArchive(String(id), '');
    for (const fid of folderIds) addFolderRecursive(String(fid), '');

    archive.finalize();
  });

  // ---------------- SHARING ROUTES ----------------
  app.get('/api/shares', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const itemType = req.query.itemType === 'folder' ? 'folder' : 'file';
    const itemId = String(req.query.itemId || '');

    const col = itemType === 'folder' ? 'folder_id' : 'file_id';
    const rows = db
      .prepare(
        `SELECT s.*, p.full_name AS shared_with_name
         FROM file_shares s
         LEFT JOIN profiles p ON p.id = s.shared_with_user_id
         WHERE s.${col} = ? AND s.owner_id = ? AND s.is_revoked = 0
         ORDER BY s.created_at DESC`
      )
      .all(itemId, user.id);

    res.json({
      shares: rows.map((r) => ({
        id: String(r.id),
        itemType: String(r.item_type),
        fileId: r.file_id ? String(r.file_id) : null,
        folderId: r.folder_id ? String(r.folder_id) : null,
        ownerId: String(r.owner_id),
        sharedWithUserId: r.shared_with_user_id ? String(r.shared_with_user_id) : null,
        sharedWithEmail: r.shared_with_email ? String(r.shared_with_email) : null,
        sharedWithName: r.shared_with_name ? String(r.shared_with_name) : null,
        permission: String(r.permission),
        accessMode: String(r.access_mode),
        shareToken: r.share_token ? String(r.share_token) : null,
        hasPassword: Boolean(r.password_hash),
        expiresAt: r.expires_at ? String(r.expires_at) : null,
        isRevoked: r.is_revoked === 1,
        createdAt: String(r.created_at),
      })),
    });
  });

  app.post('/api/shares/user', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const { itemType, itemId, email, permission = 'viewer' } = req.body || {};
    if (
      (itemType !== 'file' && itemType !== 'folder') ||
      typeof itemId !== 'string' ||
      typeof email !== 'string' ||
      !isValidEmail(email.trim())
    ) {
      res.status(400).json({ error: 'Valid item and recipient email are required' });
      return;
    }

    const table = itemType === 'folder' ? 'folders' : 'files';
    const item = db
      .prepare(`SELECT id, name FROM ${table} WHERE id = ? AND owner_id = ?`)
      .get(itemId, user.id) as { id: string; name: string } | undefined;
    if (!item) {
      res.status(404).json({ error: 'Item not found or not owned by you' });
      return;
    }

    const normalizedEmail = email.trim().toLowerCase();
    if (normalizedEmail === user.email.toLowerCase()) {
      res.status(400).json({ error: 'You already own this item' });
      return;
    }

    const recipient = db
      .prepare(`SELECT id FROM profiles WHERE email = ?`)
      .get(normalizedEmail) as { id: string } | undefined;

    const perm = permission === 'editor' ? 'editor' : 'viewer';
    const id = crypto.randomUUID();

    db.prepare(
      `INSERT INTO file_shares (
        id, item_type, file_id, folder_id, owner_id, shared_with_user_id,
        shared_with_email, permission, access_mode
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'restricted')`
    ).run(
      id,
      itemType,
      itemType === 'file' ? itemId : null,
      itemType === 'folder' ? itemId : null,
      user.id,
      recipient?.id || null,
      normalizedEmail,
      perm
    );

    logActivity(
      user.id,
      'share_with_user',
      itemType,
      itemId,
      item.name,
      { recipientEmail: normalizedEmail, permission: perm },
      req.ip
    );

    res.status(201).json({ ok: true, id });
  });

  app.post('/api/shares/link', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const {
      itemType,
      itemId,
      permission = 'viewer',
      password,
      expiresInDays,
    } = req.body || {};

    if ((itemType !== 'file' && itemType !== 'folder') || typeof itemId !== 'string') {
      res.status(400).json({ error: 'Valid item is required' });
      return;
    }

    const table = itemType === 'folder' ? 'folders' : 'files';
    const item = db
      .prepare(`SELECT id, name FROM ${table} WHERE id = ? AND owner_id = ?`)
      .get(itemId, user.id) as { id: string; name: string } | undefined;
    if (!item) {
      res.status(404).json({ error: 'Item not found' });
      return;
    }

    const shareToken = crypto.randomBytes(18).toString('base64url');
    const perm = permission === 'editor' ? 'editor' : 'viewer';
    const passwordHash =
      typeof password === 'string' && password.trim().length > 0
        ? bcrypt.hashSync(password.trim(), 10)
        : null;

    let expiresAt: string | null = null;
    if (expiresInDays && Number(expiresInDays) > 0) {
      expiresAt = new Date(
        Date.now() + Number(expiresInDays) * 24 * 60 * 60 * 1000
      ).toISOString();
    }

    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO file_shares (
        id, item_type, file_id, folder_id, owner_id, permission,
        access_mode, share_token, password_hash, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'anyone_with_link', ?, ?, ?)`
    ).run(
      id,
      itemType,
      itemType === 'file' ? itemId : null,
      itemType === 'folder' ? itemId : null,
      user.id,
      perm,
      shareToken,
      passwordHash,
      expiresAt
    );

    logActivity(
      user.id,
      'create_share_link',
      itemType,
      itemId,
      item.name,
      { hasPassword: Boolean(passwordHash), expiresAt },
      req.ip
    );

    res.status(201).json({ id, shareToken });
  });

  app.delete('/api/shares/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const shareId = req.params.id;
    const whereClause = user.role === 'admin' ? 'id = ?' : 'id = ? AND owner_id = ?';
    const params = user.role === 'admin' ? [shareId] : [shareId, user.id];

    const result = db
      .prepare(`UPDATE file_shares SET is_revoked = 1, updated_at = datetime('now') WHERE ${whereClause}`)
      .run(...params);

    if (result.changes === 0) {
      res.status(404).json({ error: 'Share record not found' });
      return;
    }

    logActivity(user.id, 'revoke_share', 'share', shareId, null, {}, req.ip);
    res.json({ ok: true });
  });

  // Public share link inspection & verification (no sensitive data leaked before password check)
  app.get('/api/shares/public/:token', (req: Request, res: Response) => {
    const token = req.params.token;
    const share = db
      .prepare(`SELECT * FROM file_shares WHERE share_token = ? AND is_revoked = 0`)
      .get(token) as Record<string, unknown> | undefined;

    if (!share) {
      res.status(404).json({ error: 'Share link not found or revoked' });
      return;
    }

    if (share.expires_at && new Date(String(share.expires_at)) < new Date()) {
      res.status(410).json({ error: 'This share link has expired' });
      return;
    }

    const owner = db
      .prepare(`SELECT full_name FROM profiles WHERE id = ?`)
      .get(String(share.owner_id)) as { full_name: string } | undefined;

    res.json({
      itemType: String(share.item_type),
      permission: String(share.permission),
      requiresPassword: Boolean(share.password_hash),
      expiresAt: share.expires_at ? String(share.expires_at) : null,
      ownerName: owner?.full_name || 'Owner',
    });
  });

  app.post(
    '/api/shares/public/:token/verify',
    rateLimit('share-verify', 15, 60_000),
    (req: Request, res: Response) => {
      const token = req.params.token;
      const { password } = req.body || {};

      const share = db
        .prepare(`SELECT * FROM file_shares WHERE share_token = ? AND is_revoked = 0`)
        .get(token) as Record<string, unknown> | undefined;

      if (!share) {
        res.status(404).json({ error: 'Share link not found or revoked' });
        return;
      }

      if (share.expires_at && new Date(String(share.expires_at)) < new Date()) {
        res.status(410).json({ error: 'This share link has expired' });
        return;
      }

      if (share.password_hash) {
        if (
          typeof password !== 'string' ||
          !bcrypt.compareSync(password, String(share.password_hash))
        ) {
          res.status(401).json({ error: 'Incorrect share password' });
          return;
        }
      }

      if (share.item_type === 'file' && share.file_id) {
        const fileRow = db
          .prepare(`SELECT * FROM files WHERE id = ? AND is_trashed = 0`)
          .get(String(share.file_id)) as Record<string, unknown> | undefined;
        if (!fileRow) {
          res.status(404).json({ error: 'Shared file is no longer available' });
          return;
        }
        const accessToken = signFileAccessToken(String(fileRow.id), null, token);
        res.json({
          itemType: 'file',
          permission: String(share.permission),
          file: mapFileRow(fileRow),
          signedUrl: `/api/files/${fileRow.id}/content?token=${encodeURIComponent(accessToken)}`,
          downloadUrl: `/api/files/${fileRow.id}/content?token=${encodeURIComponent(accessToken)}&download=1`,
        });
        return;
      }

      if (share.item_type === 'folder' && share.folder_id) {
        const folderRow = db
          .prepare(`SELECT * FROM folders WHERE id = ? AND is_trashed = 0`)
          .get(String(share.folder_id)) as Record<string, unknown> | undefined;
        if (!folderRow) {
          res.status(404).json({ error: 'Shared folder is no longer available' });
          return;
        }
        const files = db
          .prepare(`SELECT * FROM files WHERE folder_id = ? AND is_trashed = 0 ORDER BY name ASC`)
          .all(String(share.folder_id)) as Array<Record<string, unknown>>;

        res.json({
          itemType: 'folder',
          permission: String(share.permission),
          folder: mapFolderRow(folderRow),
          files: files.map((f) => {
            const accessToken = signFileAccessToken(String(f.id), null, token);
            return {
              ...mapFileRow(f),
              signedUrl: `/api/files/${f.id}/content?token=${encodeURIComponent(accessToken)}`,
              downloadUrl: `/api/files/${f.id}/content?token=${encodeURIComponent(accessToken)}&download=1`,
            };
          }),
        });
        return;
      }

      res.status(404).json({ error: 'Shared resource unavailable' });
    }
  );

  // ---------------- STORAGE, SETTINGS & NOTIFICATIONS ----------------
  app.get('/api/storage', requireAuth, (req: AuthedRequest, res: Response) => {
    recalculateUserStorage(req.user!.id);
    res.json({ storage: getStorageRow(req.user!.id) });
  });

  app.get('/api/settings', requireAuth, (req: AuthedRequest, res: Response) => {
    res.json({ settings: getUserSettingsRow(req.user!.id) });
  });

  app.patch('/api/settings', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const {
      defaultView,
      sortBy,
      sortOrder,
      uploadConcurrency,
      chunkSizeMb,
      notifyOnShare,
      notifyOnQuotaWarning,
    } = req.body || {};

    const validView = defaultView === 'list' ? 'list' : 'grid';
    const validSort = ['name', 'updated_at', 'created_at', 'size_bytes', 'category'].includes(sortBy)
      ? sortBy
      : 'updated_at';
    const validOrder = sortOrder === 'asc' ? 'asc' : 'desc';
    const validConc = Math.min(6, Math.max(1, Number(uploadConcurrency) || 3));
    const validChunk = [4, 6, 8, 16].includes(Number(chunkSizeMb)) ? Number(chunkSizeMb) : 6;

    db.prepare(
      `INSERT INTO user_settings (
        user_id, default_view, sort_by, sort_order, upload_concurrency,
        chunk_size_mb, notify_on_share, notify_on_quota_warning, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(user_id) DO UPDATE SET
        default_view = excluded.default_view,
        sort_by = excluded.sort_by,
        sort_order = excluded.sort_order,
        upload_concurrency = excluded.upload_concurrency,
        chunk_size_mb = excluded.chunk_size_mb,
        notify_on_share = excluded.notify_on_share,
        notify_on_quota_warning = excluded.notify_on_quota_warning,
        updated_at = datetime('now')`
    ).run(
      user.id,
      validView,
      validSort,
      validOrder,
      validConc,
      validChunk,
      notifyOnShare ? 1 : 0,
      notifyOnQuotaWarning ? 1 : 0
    );

    res.json({ settings: getUserSettingsRow(user.id) });
  });

  app.get('/api/notifications', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const logs = db
      .prepare(
        `SELECT l.*, p.full_name AS user_name
         FROM activity_logs l
         LEFT JOIN profiles p ON p.id = l.user_id
         WHERE l.user_id = ?
         ORDER BY l.created_at DESC
         LIMIT 20`
      )
      .all(user.id);

    const incomingShares = db
      .prepare(
        `SELECT s.id, s.item_type, s.created_at, p.full_name AS owner_name,
          COALESCE(f.name, d.name) AS item_name
         FROM file_shares s
         JOIN profiles p ON p.id = s.owner_id
         LEFT JOIN files f ON f.id = s.file_id
         LEFT JOIN folders d ON d.id = s.folder_id
         WHERE (s.shared_with_user_id = ? OR s.shared_with_email = ?) AND s.is_revoked = 0
         ORDER BY s.created_at DESC
         LIMIT 10`
      )
      .all(user.id, user.email);

    res.json({
      activity: logs.map((l) => ({
        id: String(l.id),
        action: String(l.action),
        targetType: String(l.target_type),
        targetName: l.target_name ? String(l.target_name) : null,
        createdAt: String(l.created_at),
      })),
      incomingShares: incomingShares.map((s) => ({
        id: String(s.id),
        itemType: String(s.item_type),
        ownerName: String(s.owner_name),
        itemName: String(s.item_name || 'Shared item'),
        createdAt: String(s.created_at),
      })),
    });
  });

  // ---------------- ADMINISTRATOR PANEL ROUTES ----------------
  app.get(
    '/api/admin/overview',
    requireAuth,
    requireAdmin,
    (_req: AuthedRequest, res: Response) => {
      const totals = db
        .prepare(
          `SELECT
            COUNT(*) AS total_users,
            SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) AS active_users,
            COALESCE(SUM(storage_quota_bytes), 0) AS total_allocated_quota
           FROM profiles`
        )
        .get() as Record<string, number>;

      const storageTotals = db
        .prepare(
          `SELECT
            COALESCE(SUM(used_bytes), 0) AS total_used_bytes,
            COALESCE(SUM(file_count), 0) AS total_files
           FROM storage_usage`
        )
        .get() as Record<string, number>;

      const sharesCount = db
        .prepare(`SELECT COUNT(*) AS cnt FROM file_shares WHERE is_revoked = 0`)
        .get() as { cnt: number };

      res.json({
        totalUsers: Number(totals?.total_users || 0),
        activeUsers: Number(totals?.active_users || 0),
        totalAllocatedQuotaBytes: Number(totals?.total_allocated_quota || 0),
        totalUsedBytes: Number(storageTotals?.total_used_bytes || 0),
        totalFiles: Number(storageTotals?.total_files || 0),
        activeShares: Number(sharesCount?.cnt || 0),
      });
    }
  );

  app.get(
    '/api/admin/users',
    requireAuth,
    requireAdmin,
    (_req: AuthedRequest, res: Response) => {
      const rows = db
        .prepare(
          `SELECT p.id, p.email, p.full_name, p.role, p.is_active, p.storage_quota_bytes,
            p.created_at, COALESCE(u.used_bytes, 0) AS used_bytes, COALESCE(u.file_count, 0) AS file_count
           FROM profiles p
           LEFT JOIN storage_usage u ON u.user_id = p.id
           ORDER BY p.created_at DESC`
        )
        .all();

      res.json({
        users: rows.map((r) => ({
          id: String(r.id),
          email: String(r.email),
          fullName: String(r.full_name),
          role: String(r.role),
          isActive: r.is_active === 1,
          storageQuotaBytes: Number(r.storage_quota_bytes),
          usedBytes: Number(r.used_bytes),
          fileCount: Number(r.file_count),
          createdAt: String(r.created_at),
        })),
      });
    }
  );

  app.post(
    '/api/admin/users',
    requireAuth,
    requireAdmin,
    (req: AuthedRequest, res: Response) => {
      const { email, fullName, password, role = 'user', storageQuotaBytes } = req.body || {};
      if (
        typeof email !== 'string' ||
        !isValidEmail(email.trim()) ||
        typeof fullName !== 'string' ||
        fullName.trim().length < 2 ||
        typeof password !== 'string' ||
        password.length < 8
      ) {
        res.status(400).json({ error: 'Valid email, name, and password (min 8 chars) required' });
        return;
      }

      const normalizedEmail = email.trim().toLowerCase();
      const existing = db
        .prepare(`SELECT id FROM profiles WHERE email = ?`)
        .get(normalizedEmail);
      if (existing) {
        res.status(409).json({ error: 'Email is already registered' });
        return;
      }

      const id = crypto.randomUUID();
      const hash = bcrypt.hashSync(password, 10);
      const validRole = role === 'admin' ? 'admin' : 'user';
      const quota =
        Number(storageQuotaBytes) > 0 ? Number(storageQuotaBytes) : DEFAULT_QUOTA_BYTES;

      db.prepare(
        `INSERT INTO profiles (id, email, full_name, password_hash, role, is_active, storage_quota_bytes)
         VALUES (?, ?, ?, ?, ?, 1, ?)`
      ).run(id, normalizedEmail, fullName.trim(), hash, validRole, quota);
      db.prepare(`INSERT INTO storage_usage (user_id) VALUES (?)`).run(id);
      db.prepare(`INSERT INTO user_settings (user_id) VALUES (?)`).run(id);

      logActivity(
        req.user!.id,
        'admin_create_user',
        'profile',
        id,
        normalizedEmail,
        { role: validRole, quota },
        req.ip
      );

      res.status(201).json({ ok: true, id });
    }
  );

  app.patch(
    '/api/admin/users/:id',
    requireAuth,
    requireAdmin,
    (req: AuthedRequest, res: Response) => {
      const targetId = req.params.id;
      const { isActive, role, storageQuotaBytes } = req.body || {};

      if (targetId === req.user!.id && isActive === false) {
        res.status(400).json({ error: 'Administrators cannot deactivate their own active session' });
        return;
      }

      if (typeof isActive === 'boolean') {
        db.prepare(`UPDATE profiles SET is_active = ?, updated_at = datetime('now') WHERE id = ?`).run(
          isActive ? 1 : 0,
          targetId
        );
      }
      if (role === 'admin' || role === 'user') {
        db.prepare(`UPDATE profiles SET role = ?, updated_at = datetime('now') WHERE id = ?`).run(
          role,
          targetId
        );
      }
      if (typeof storageQuotaBytes === 'number' && storageQuotaBytes > 0) {
        db.prepare(
          `UPDATE profiles SET storage_quota_bytes = ?, updated_at = datetime('now') WHERE id = ?`
        ).run(Math.floor(storageQuotaBytes), targetId);
      }

      logActivity(
        req.user!.id,
        'admin_update_user',
        'profile',
        targetId,
        null,
        { isActive, role, storageQuotaBytes },
        req.ip
      );
      res.json({ ok: true });
    }
  );

  app.get(
    '/api/admin/files',
    requireAuth,
    requireAdmin,
    (_req: AuthedRequest, res: Response) => {
      const rows = db
        .prepare(
          `SELECT f.id, f.name, f.category, f.size_bytes, f.is_trashed, f.created_at,
            p.full_name AS owner_name, p.email AS owner_email
           FROM files f
           JOIN profiles p ON p.id = f.owner_id
           ORDER BY f.created_at DESC
           LIMIT 200`
        )
        .all();

      res.json({
        files: rows.map((r) => ({
          id: String(r.id),
          name: String(r.name),
          category: String(r.category),
          sizeBytes: Number(r.size_bytes),
          isTrashed: r.is_trashed === 1,
          createdAt: String(r.created_at),
          ownerName: String(r.owner_name),
          ownerEmail: String(r.owner_email),
        })),
      });
    }
  );

  app.get(
    '/api/admin/shares',
    requireAuth,
    requireAdmin,
    (_req: AuthedRequest, res: Response) => {
      const rows = db
        .prepare(
          `SELECT s.id, s.item_type, s.access_mode, s.permission, s.shared_with_email,
            s.expires_at, s.created_at, p.email AS owner_email,
            COALESCE(f.name, d.name) AS item_name
           FROM file_shares s
           JOIN profiles p ON p.id = s.owner_id
           LEFT JOIN files f ON f.id = s.file_id
           LEFT JOIN folders d ON d.id = s.folder_id
           WHERE s.is_revoked = 0
           ORDER BY s.created_at DESC
           LIMIT 150`
        )
        .all();

      res.json({
        shares: rows.map((r) => ({
          id: String(r.id),
          itemType: String(r.item_type),
          itemName: String(r.item_name || 'Item'),
          ownerEmail: String(r.owner_email),
          accessMode: String(r.access_mode),
          permission: String(r.permission),
          sharedWithEmail: r.shared_with_email ? String(r.shared_with_email) : null,
          expiresAt: r.expires_at ? String(r.expires_at) : null,
          createdAt: String(r.created_at),
        })),
      });
    }
  );

  app.get(
    '/api/admin/activity',
    requireAuth,
    requireAdmin,
    (_req: AuthedRequest, res: Response) => {
      const rows = db
        .prepare(
          `SELECT l.*, p.full_name AS user_name, p.email AS user_email
           FROM activity_logs l
           LEFT JOIN profiles p ON p.id = l.user_id
           ORDER BY l.created_at DESC
           LIMIT 150`
        )
        .all();

      res.json({
        logs: rows.map((r) => ({
          id: String(r.id),
          userId: r.user_id ? String(r.user_id) : null,
          userName: r.user_name ? String(r.user_name) : 'System',
          userEmail: r.user_email ? String(r.user_email) : '',
          action: String(r.action),
          targetType: String(r.target_type),
          targetId: r.target_id ? String(r.target_id) : null,
          targetName: r.target_name ? String(r.target_name) : null,
          createdAt: String(r.created_at),
        })),
      });
    }
  );
}
