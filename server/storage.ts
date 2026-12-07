import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import express from 'express';
import {
  db,
  classifyFileCategory,
  recalculateUserStorage,
  logActivity,
} from './db.ts';
import {
  requireAuth,
  verifyFileAccessToken,
  type AuthedRequest,
} from './auth.ts';

export const BLOB_ROOT_DIR = process.env.STORAGE_DATA_DIR
  ? path.resolve(process.cwd(), process.env.STORAGE_DATA_DIR)
  : path.resolve(process.cwd(), 'data', 'blobs');

fs.mkdirSync(BLOB_ROOT_DIR, { recursive: true });

export function resolveSafeBlobPath(storagePath: string): string {
  // storagePath format: "<userId>/<uuid>"
  const cleaned = storagePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const resolved = path.resolve(BLOB_ROOT_DIR, cleaned);
  if (!resolved.startsWith(BLOB_ROOT_DIR + path.sep)) {
    throw new Error('Invalid storage path boundary');
  }
  return resolved;
}

function parseTusMetadata(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const spaceIdx = trimmed.indexOf(' ');
    if (spaceIdx === -1) {
      result[trimmed] = '';
    } else {
      const key = trimmed.slice(0, spaceIdx).trim();
      const valB64 = trimmed.slice(spaceIdx + 1).trim();
      try {
        result[key] = Buffer.from(valB64, 'base64').toString('utf8');
      } catch {
        result[key] = valB64;
      }
    }
  }
  return result;
}

function sanitizeFileName(rawName: string): string {
  const base = path.basename(rawName || 'untitled').replace(/[\x00-\x1f<>:"/\\|?*]/g, '_').trim();
  return base || 'untitled';
}

function ensureNestedFolderPath(
  ownerId: string,
  baseFolderId: string | null,
  relativePath: string
): string | null {
  if (!relativePath) return baseFolderId;
  const normalized = relativePath.replace(/\\/g, '/');
  const parts = normalized.split('/').filter(Boolean);
  if (parts.length <= 1) return baseFolderId; // Only filename, no subfolders

  const dirParts = parts.slice(0, -1);
  let currentParentId = baseFolderId;

  for (const rawFolderName of dirParts) {
    const folderName = sanitizeFileName(rawFolderName);
    const existing = currentParentId
      ? (db
          .prepare(
            `SELECT id FROM folders
             WHERE owner_id = ? AND parent_id = ? AND name = ? AND is_trashed = 0`
          )
          .get(ownerId, currentParentId, folderName) as { id: string } | undefined)
      : (db
          .prepare(
            `SELECT id FROM folders
             WHERE owner_id = ? AND parent_id IS NULL AND name = ? AND is_trashed = 0`
          )
          .get(ownerId, folderName) as { id: string } | undefined);

    if (existing) {
      currentParentId = existing.id;
    } else {
      const newFolderId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO folders (id, owner_id, parent_id, name, color)
         VALUES (?, ?, ?, ?, '#1D63DC')`
      ).run(newFolderId, ownerId, currentParentId, folderName);
      currentParentId = newFolderId;
    }
  }

  return currentParentId;
}

export function canUserReadFile(
  fileId: string,
  userId: string | null,
  shareToken: string | null
): { allowed: boolean; file?: Record<string, unknown> } {
  const file = db
    .prepare(`SELECT * FROM files WHERE id = ?`)
    .get(fileId) as Record<string, unknown> | undefined;
  if (!file) return { allowed: false };

  if (userId) {
    if (file.owner_id === userId) return { allowed: true, file };
    const profile = db
      .prepare(`SELECT role, is_active FROM profiles WHERE id = ?`)
      .get(userId) as { role: string; is_active: number } | undefined;
    if (profile?.role === 'admin' && profile.is_active === 1) {
      return { allowed: true, file };
    }

    const userShare = db
      .prepare(
        `SELECT id FROM file_shares
         WHERE file_id = ? AND shared_with_user_id = ? AND is_revoked = 0
           AND (expires_at IS NULL OR datetime(expires_at) > datetime('now'))`
      )
      .get(fileId, userId);
    if (userShare) return { allowed: true, file };
  }

  if (shareToken) {
    const linkShare = db
      .prepare(
        `SELECT id FROM file_shares
         WHERE share_token = ? AND is_revoked = 0
           AND (expires_at IS NULL OR datetime(expires_at) > datetime('now'))
           AND (file_id = ? OR folder_id = ?)`
      )
      .get(shareToken, fileId, (file.folder_id as string) || '');
    if (linkShare) return { allowed: true, file };
  }

  return { allowed: false };
}

export function registerStorageAndTusRoutes(app: Express) {
  // TUS v1.0.0 CORS & Capabilities Preflight
  const setTusHeaders = (res: Response) => {
    res.setHeader('Tus-Resumable', '1.0.0');
    res.setHeader('Tus-Version', '1.0.0');
    res.setHeader('Tus-Max-Size', String(50 * 1024 * 1024 * 1024)); // 50 GB max single file
    res.setHeader('Tus-Extension', 'creation,termination');
    res.setHeader(
      'Access-Control-Expose-Headers',
      'Location, Upload-Offset, Upload-Length, Tus-Resumable, Tus-Version, Tus-Max-Size, Tus-Extension, X-File-Id'
    );
  };

  app.options('/api/tus', (_req, res) => {
    setTusHeaders(res);
    res.status(204).end();
  });

  app.options('/api/tus/:uploadId', (_req, res) => {
    setTusHeaders(res);
    res.status(204).end();
  });

  // TUS POST: Create upload session & enforce storage quota before accepting bytes
  app.post('/api/tus', requireAuth, (req: AuthedRequest, res: Response) => {
    setTusHeaders(res);
    const user = req.user!;
    const uploadLengthHeader = req.headers['upload-length'];
    const totalBytes = Number(uploadLengthHeader);

    if (!Number.isFinite(totalBytes) || totalBytes < 0) {
      res.status(400).json({ error: 'Invalid Upload-Length header' });
      return;
    }

    const usage = db
      .prepare(`SELECT used_bytes FROM storage_usage WHERE user_id = ?`)
      .get(user.id) as { used_bytes: number } | undefined;
    const usedBytes = usage?.used_bytes ?? 0;

    if (usedBytes + totalBytes > user.storageQuotaBytes) {
      res.status(413).json({
        error: 'Storage quota exceeded. Free up space or request an administrator quota increase.',
      });
      return;
    }

    const meta = parseTusMetadata(req.headers['upload-metadata'] as string | undefined);
    const fileName = sanitizeFileName(meta.filename || 'untitled');
    const mimeType = (meta.filetype || 'application/octet-stream').slice(0, 200);
    const requestedFolderId = meta.folderId && meta.folderId !== 'null' ? meta.folderId : null;
    const relativePath = meta.relativePath || '';

    let targetFolderId = requestedFolderId;
    if (targetFolderId) {
      const folderExists = db
        .prepare(`SELECT id FROM folders WHERE id = ? AND owner_id = ? AND is_trashed = 0`)
        .get(targetFolderId, user.id);
      if (!folderExists) targetFolderId = null;
    }

    if (relativePath) {
      targetFolderId = ensureNestedFolderPath(user.id, targetFolderId, relativePath);
    }

    const uploadId = crypto.randomUUID();
    const storagePath = `${user.id}/${uploadId}`;
    const absPath = resolveSafeBlobPath(storagePath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, Buffer.alloc(0));

    db.prepare(
      `INSERT INTO upload_sessions (
        id, user_id, folder_id, file_name, mime_type, total_bytes,
        uploaded_bytes, storage_path, tus_upload_id, status
      ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, 'in_progress')`
    ).run(uploadId, user.id, targetFolderId, fileName, mimeType, totalBytes, storagePath, uploadId);

    // Handle zero-byte files immediately
    if (totalBytes === 0) {
      const fileId = finalizeCompletedUpload(uploadId, user.id);
      if (fileId) res.setHeader('X-File-Id', fileId);
    }

    const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'http';
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    const location = `${protocol}://${host}/api/tus/${uploadId}`;
    res.setHeader('Location', location);
    res.status(201).end();
  });

  // TUS HEAD: Query current byte offset for resuming interrupted uploads
  app.head('/api/tus/:uploadId', requireAuth, (req: AuthedRequest, res: Response) => {
    setTusHeaders(res);
    const user = req.user!;
    const { uploadId } = req.params;

    const session = db
      .prepare(`SELECT * FROM upload_sessions WHERE id = ? AND user_id = ?`)
      .get(uploadId, user.id) as
      | {
          id: string;
          total_bytes: number;
          uploaded_bytes: number;
          storage_path: string;
          status: string;
        }
      | undefined;

    if (!session || session.status === 'cancelled') {
      res.status(404).end();
      return;
    }

    let diskOffset = session.uploaded_bytes;
    try {
      const absPath = resolveSafeBlobPath(session.storage_path);
      if (fs.existsSync(absPath)) {
        diskOffset = fs.statSync(absPath).size;
      }
    } catch {
      res.status(404).end();
      return;
    }

    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Upload-Offset', String(diskOffset));
    res.setHeader('Upload-Length', String(session.total_bytes));
    res.status(200).end();
  });

  // TUS PATCH: Stream raw chunk directly to disk at Upload-Offset (never buffered in RAM)
  app.patch('/api/tus/:uploadId', requireAuth, (req: AuthedRequest, res: Response) => {
    setTusHeaders(res);
    const user = req.user!;
    const { uploadId } = req.params;

    if (req.headers['content-type'] !== 'application/offset+octet-stream') {
      res.status(415).json({ error: 'Expected application/offset+octet-stream' });
      return;
    }

    const offset = Number(req.headers['upload-offset']);
    if (!Number.isFinite(offset) || offset < 0) {
      res.status(400).json({ error: 'Invalid Upload-Offset' });
      return;
    }

    const session = db
      .prepare(`SELECT * FROM upload_sessions WHERE id = ? AND user_id = ?`)
      .get(uploadId, user.id) as
      | {
          id: string;
          total_bytes: number;
          uploaded_bytes: number;
          storage_path: string;
          status: string;
        }
      | undefined;

    if (!session || session.status === 'cancelled') {
      res.status(404).end();
      return;
    }

    const absPath = resolveSafeBlobPath(session.storage_path);
    const currentSize = fs.existsSync(absPath) ? fs.statSync(absPath).size : 0;
    if (offset !== currentSize) {
      res.status(409).json({ error: 'Offset mismatch', expectedOffset: currentSize });
      return;
    }

    let bytesWritten = 0;
    const writeStream = fs.createWriteStream(absPath, {
      flags: 'r+',
      start: offset,
    });

    let aborted = false;

    req.on('data', (chunk: Buffer) => {
      bytesWritten += chunk.length;
      if (offset + bytesWritten > session.total_bytes) {
        aborted = true;
        writeStream.destroy();
        res.status(413).json({ error: 'Chunk exceeds Upload-Length' });
      }
    });

    req.pipe(writeStream);

    writeStream.on('finish', () => {
      if (aborted) return;
      const newOffset = offset + bytesWritten;
      db.prepare(
        `UPDATE upload_sessions SET uploaded_bytes = ?, status = 'in_progress', updated_at = datetime('now') WHERE id = ?`
      ).run(newOffset, uploadId);

      res.setHeader('Upload-Offset', String(newOffset));

      if (newOffset >= session.total_bytes && session.status !== 'completed') {
        const fileId = finalizeCompletedUpload(uploadId, user.id, req.ip);
        if (fileId) res.setHeader('X-File-Id', fileId);
      }

      res.status(204).end();
    });

    writeStream.on('error', () => {
      if (!aborted && !res.headersSent) {
        db.prepare(
          `UPDATE upload_sessions SET status = 'failed', updated_at = datetime('now') WHERE id = ?`
        ).run(uploadId);
        res.status(500).json({ error: 'Disk write failed during chunk upload' });
      }
    });
  });

  // TUS DELETE: Terminate & clean up partial upload
  app.delete('/api/tus/:uploadId', requireAuth, (req: AuthedRequest, res: Response) => {
    setTusHeaders(res);
    const user = req.user!;
    const { uploadId } = req.params;

    const session = db
      .prepare(`SELECT storage_path, status FROM upload_sessions WHERE id = ? AND user_id = ?`)
      .get(uploadId, user.id) as { storage_path: string; status: string } | undefined;

    if (!session) {
      res.status(404).end();
      return;
    }

    if (session.status !== 'completed') {
      try {
        const absPath = resolveSafeBlobPath(session.storage_path);
        if (fs.existsSync(absPath)) fs.unlinkSync(absPath);
      } catch {
        // ignore missing blob
      }
      db.prepare(
        `UPDATE upload_sessions SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?`
      ).run(uploadId);
    }

    res.status(204).end();
  });

  // Signed URL content delivery with HTTP Range support (video/audio seeking & streaming)
  app.get('/api/files/:id/content', (req: Request, res: Response) => {
    const fileId = req.params.id;
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const download = req.query.download === '1';

    const decoded = verifyFileAccessToken(token);
    if (!decoded || decoded.fileId !== fileId) {
      res.status(403).json({ error: 'Invalid or expired signed URL' });
      return;
    }

    const access = canUserReadFile(fileId, decoded.userId, decoded.shareToken);
    if (!access.allowed || !access.file) {
      res.status(404).json({ error: 'File not found or access revoked' });
      return;
    }

    const file = access.file;
    let absPath: string;
    try {
      absPath = resolveSafeBlobPath(file.storage_path as string);
    } catch {
      res.status(403).json({ error: 'Invalid file storage path' });
      return;
    }

    if (!fs.existsSync(absPath)) {
      res.status(404).json({ error: 'Stored file object not found on disk' });
      return;
    }

    db.prepare(`UPDATE files SET last_accessed_at = datetime('now') WHERE id = ?`).run(fileId);

    const stat = fs.statSync(absPath);
    const totalSize = stat.size;
    const mimeType = (file.mime_type as string) || 'application/octet-stream';
    const fileName = (file.name as string) || 'file';
    const encodedName = encodeURIComponent(fileName);

    res.setHeader('Content-Type', mimeType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.setHeader(
      'Content-Disposition',
      `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodedName}`
    );

    const rangeHeader = req.headers.range;
    if (rangeHeader && totalSize > 0) {
      const parts = rangeHeader.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? Math.min(parseInt(parts[1], 10), totalSize - 1) : totalSize - 1;
      if (Number.isNaN(start) || start < 0 || start > end) {
        res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
        return;
      }
      const chunkSize = end - start + 1;
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
      res.setHeader('Content-Length', String(chunkSize));
      fs.createReadStream(absPath, { start, end }).pipe(res);
      return;
    }

    res.setHeader('Content-Length', String(totalSize));
    fs.createReadStream(absPath).pipe(res);
  });
}

function finalizeCompletedUpload(
  uploadId: string,
  userId: string,
  ipAddress?: string
): string | null {
  const session = db
    .prepare(`SELECT * FROM upload_sessions WHERE id = ? AND user_id = ?`)
    .get(uploadId, userId) as
    | {
        id: string;
        folder_id: string | null;
        file_name: string;
        mime_type: string;
        total_bytes: number;
        storage_path: string;
      }
    | undefined;

  if (!session) return null;

  const fileId = crypto.randomUUID();
  const ext = path.extname(session.file_name).toLowerCase().replace('.', '');
  const category = classifyFileCategory(session.file_name, session.mime_type);

  db.prepare(
    `INSERT INTO files (
      id, owner_id, folder_id, name, extension, mime_type, category, size_bytes, storage_path
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    fileId,
    userId,
    session.folder_id,
    session.file_name,
    ext,
    session.mime_type,
    category,
    session.total_bytes,
    session.storage_path
  );

  db.prepare(
    `UPDATE upload_sessions SET status = 'completed', uploaded_bytes = total_bytes, updated_at = datetime('now') WHERE id = ?`
  ).run(uploadId);

  recalculateUserStorage(userId);
  logActivity(
    userId,
    'upload',
    'file',
    fileId,
    session.file_name,
    { sizeBytes: session.total_bytes, category },
    ipAddress
  );

  return fileId;
}
