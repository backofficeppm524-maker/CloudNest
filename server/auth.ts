import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { Request, Response, NextFunction } from 'express';
import { db } from './db.ts';

// Keep JWT signing key in server memory if not provided via env (never hardcoded literal secret)
const RUNTIME_JWT_SECRET =
  process.env.JWT_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

const RUNTIME_SIGNED_URL_SECRET =
  process.env.SIGNED_URL_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

export interface AuthenticatedUser {
  id: string;
  email: string;
  fullName: string;
  role: 'admin' | 'user';
  isActive: boolean;
  storageQuotaBytes: number;
  avatarUrl: string | null;
}

export interface AuthedRequest extends Request {
  user?: AuthenticatedUser;
}

export function signAuthToken(userId: string): string {
  return jwt.sign({ sub: userId }, RUNTIME_JWT_SECRET, { expiresIn: '24h' });
}

export function verifyAuthToken(token: string): { sub: string } | null {
  try {
    const decoded = jwt.verify(token, RUNTIME_JWT_SECRET) as { sub?: string };
    if (!decoded?.sub) return null;
    return { sub: decoded.sub };
  } catch {
    return null;
  }
}

export function signFileAccessToken(
  fileId: string,
  userId: string | null,
  shareToken?: string | null
): string {
  return jwt.sign(
    { fileId, userId, shareToken: shareToken || null, purpose: 'file-access' },
    RUNTIME_SIGNED_URL_SECRET,
    { expiresIn: '10m' }
  );
}

export function verifyFileAccessToken(token: string): {
  fileId: string;
  userId: string | null;
  shareToken: string | null;
} | null {
  try {
    const decoded = jwt.verify(token, RUNTIME_SIGNED_URL_SECRET) as {
      fileId?: string;
      userId?: string | null;
      shareToken?: string | null;
      purpose?: string;
    };
    if (decoded?.purpose !== 'file-access' || !decoded.fileId) return null;
    return {
      fileId: decoded.fileId,
      userId: decoded.userId ?? null,
      shareToken: decoded.shareToken ?? null,
    };
  } catch {
    return null;
  }
}

export function loadUserById(userId: string): AuthenticatedUser | null {
  const row = db
    .prepare(
      `SELECT id, email, full_name, avatar_url, role, is_active, storage_quota_bytes
       FROM profiles WHERE id = ?`
    )
    .get(userId) as
    | {
        id: string;
        email: string;
        full_name: string;
        avatar_url: string | null;
        role: 'admin' | 'user';
        is_active: number;
        storage_quota_bytes: number;
      }
    | undefined;

  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    avatarUrl: row.avatar_url,
    role: row.role,
    isActive: row.is_active === 1,
    storageQuotaBytes: row.storage_quota_bytes,
  };
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const token = authHeader.slice(7).trim();
  const payload = verifyAuthToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Invalid or expired session' });
    return;
  }

  const user = loadUserById(payload.sub);
  if (!user) {
    res.status(401).json({ error: 'User account not found' });
    return;
  }
  if (!user.isActive) {
    res.status(403).json({ error: 'Account has been deactivated by an administrator' });
    return;
  }

  req.user = user;
  next();
}

export function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (req.user.role !== 'admin') {
    res.status(403).json({ error: 'Administrator privileges required' });
    return;
  }
  next();
}

// Simple sliding-window rate limiter for auth & share password attempts
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(keyPrefix: string, maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${keyPrefix}:${ip}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    if (bucket.count >= maxRequests) {
      res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
      return;
    }
    bucket.count += 1;
    next();
  };
}
