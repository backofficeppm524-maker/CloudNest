import React, { useState, useEffect, useCallback } from 'react';
import { X, Link2, Copy, Check, Trash2, Lock, UserPlus } from 'lucide-react';
import { apiFetch } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import type { FileShareRecord } from '../types/drive';
import { formatDate } from '../utils/format';

interface ShareModalProps {
  itemType: 'file' | 'folder';
  itemId: string;
  itemName: string;
  onClose: () => void;
}

export function ShareModal({ itemType, itemId, itemName, onClose }: ShareModalProps) {
  const { token } = useAuth();
  const [shares, setShares] = useState<FileShareRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Share with user form
  const [email, setEmail] = useState('');
  const [userPerm, setUserPerm] = useState<'viewer' | 'editor'>('viewer');
  const [submittingUser, setSubmittingUser] = useState(false);

  // Create link form
  const [linkPerm, setLinkPerm] = useState<'viewer' | 'editor'>('viewer');
  const [linkPassword, setLinkPassword] = useState('');
  const [expiresInDays, setExpiresInDays] = useState<string>('0');
  const [creatingLink, setCreatingLink] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadShares = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const res = await apiFetch<{ shares: FileShareRecord[] }>(
        `/api/shares?itemType=${itemType}&itemId=${encodeURIComponent(itemId)}`,
        {},
        token
      );
      setShares(res.shares);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load shares');
    } finally {
      setLoading(false);
    }
  }, [token, itemType, itemId]);

  useEffect(() => {
    loadShares();
  }, [loadShares]);

  const handleShareWithUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !email.trim()) return;
    setSubmittingUser(true);
    setError(null);
    try {
      await apiFetch(
        '/api/shares/user',
        {
          method: 'POST',
          body: JSON.stringify({
            itemType,
            itemId,
            email: email.trim(),
            permission: userPerm,
          }),
        },
        token
      );
      setEmail('');
      await loadShares();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to share');
    } finally {
      setSubmittingUser(false);
    }
  };

  const handleCreateLink = async () => {
    if (!token) return;
    setCreatingLink(true);
    setError(null);
    try {
      await apiFetch(
        '/api/shares/link',
        {
          method: 'POST',
          body: JSON.stringify({
            itemType,
            itemId,
            permission: linkPerm,
            password: linkPassword.trim() || undefined,
            expiresInDays: Number(expiresInDays) > 0 ? Number(expiresInDays) : undefined,
          }),
        },
        token
      );
      setLinkPassword('');
      await loadShares();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create share link');
    } finally {
      setCreatingLink(false);
    }
  };

  const handleRevoke = async (shareId: string) => {
    if (!token) return;
    await apiFetch(`/api/shares/${shareId}`, { method: 'DELETE' }, token);
    await loadShares();
  };

  const copyShareUrl = async (shareToken: string, id: string) => {
    const url = `${window.location.origin}/?share=${encodeURIComponent(shareToken)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // ignore
    }
  };

  const userShares = shares.filter((s) => s.accessMode === 'restricted');
  const linkShares = shares.filter((s) => s.accessMode === 'anyone_with_link');

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <div className="min-w-0">
            <h2 className="font-display font-semibold text-base text-slate-900 truncate">
              Share “{itemName}”
            </h2>
            <p className="text-xs text-slate-500">
              Invite registered users or generate a protected public link
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
            aria-label="Close share dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-6 max-h-[78vh] overflow-y-auto">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
              {error}
            </div>
          )}

          {/* Invite Registered User */}
          <form onSubmit={handleShareWithUser} className="space-y-3">
            <label className="block text-xs font-semibold text-slate-700">
              Share with registered users
            </label>
            <div className="flex gap-2">
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="colleague@example.com"
                required
                className="flex-1 h-10 px-3 rounded-xl border border-slate-200 text-sm focus:border-[#1D63DC] outline-none"
              />
              <select
                value={userPerm}
                onChange={(e) => setUserPerm(e.target.value as 'viewer' | 'editor')}
                className="h-10 px-3 rounded-xl border border-slate-200 text-sm bg-white focus:border-[#1D63DC] outline-none"
              >
                <option value="viewer">Viewer</option>
                <option value="editor">Editor</option>
              </select>
              <button
                type="submit"
                disabled={submittingUser}
                className="h-10 px-4 rounded-xl bg-[#1D63DC] hover:bg-blue-700 text-white text-sm font-medium flex items-center gap-1.5 shrink-0 disabled:opacity-60 cursor-pointer"
              >
                <UserPlus className="w-4 h-4" />
                <span>Share</span>
              </button>
            </div>
          </form>

          {/* People with access */}
          {userShares.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-600">People with access</p>
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                {userShares.map((s) => (
                  <div key={s.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">
                        {s.sharedWithName || s.sharedWithEmail}
                      </p>
                      <p className="text-xs text-slate-500 truncate">
                        {s.sharedWithEmail} · <span className="capitalize">{s.permission}</span>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRevoke(s.id)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                      title="Revoke access"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="border-t border-slate-100 pt-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">Share via link</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <select
                value={linkPerm}
                onChange={(e) => setLinkPerm(e.target.value as 'viewer' | 'editor')}
                className="h-9 px-3 rounded-xl border border-slate-200 text-xs bg-white outline-none"
              >
                <option value="viewer">Viewer access</option>
                <option value="editor">Editor access</option>
              </select>

              <select
                value={expiresInDays}
                onChange={(e) => setExpiresInDays(e.target.value)}
                className="h-9 px-3 rounded-xl border border-slate-200 text-xs bg-white outline-none"
              >
                <option value="0">No expiration</option>
                <option value="1">Expires in 1 day</option>
                <option value="7">Expires in 7 days</option>
                <option value="30">Expires in 30 days</option>
              </select>

              <input
                type="password"
                value={linkPassword}
                onChange={(e) => setLinkPassword(e.target.value)}
                placeholder="Optional password"
                className="h-9 px-3 rounded-xl border border-slate-200 text-xs outline-none focus:border-[#1D63DC]"
              />
            </div>

            <button
              type="button"
              onClick={handleCreateLink}
              disabled={creatingLink}
              className="w-full h-10 rounded-xl border border-[#1D63DC] text-[#1D63DC] hover:bg-blue-50 text-sm font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Link2 className="w-4 h-4" />
              <span>{creatingLink ? 'Creating Link...' : 'Create Share Link'}</span>
            </button>

            {loading ? (
              <p className="text-xs text-slate-400">Loading active links...</p>
            ) : (
              linkShares.length > 0 && (
                <div className="space-y-2 pt-1">
                  {linkShares.map((link) => (
                    <div
                      key={link.id}
                      className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 text-xs font-medium text-slate-800">
                          <Link2 className="w-3.5 h-3.5 text-[#1D63DC] shrink-0" />
                          <span className="truncate">
                            Anyone with link ({link.permission})
                          </span>
                          {link.hasPassword && <Lock className="w-3 h-3 text-amber-600 shrink-0" />}
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                          {link.expiresAt
                            ? `Expires ${formatDate(link.expiresAt)}`
                            : 'Never expires'}
                        </p>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {link.shareToken && (
                          <button
                            type="button"
                            onClick={() => copyShareUrl(link.shareToken!, link.id)}
                            className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-[#1D63DC] text-xs font-medium text-slate-700 flex items-center gap-1 cursor-pointer"
                          >
                            {copiedId === link.id ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleRevoke(link.id)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                          title="Revoke link"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
