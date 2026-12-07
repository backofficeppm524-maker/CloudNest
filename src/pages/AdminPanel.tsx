import React, { useEffect, useState, useCallback } from 'react';
import {
  Users,
  HardDrive,
  FileText,
  Share2,
  UserPlus,
  X,
  Trash2,
  Check,
  Shield,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { apiFetch } from '../services/api';
import { formatBytes, formatDateTime } from '../utils/format';

interface AdminOverview {
  totalUsers: number;
  activeUsers: number;
  totalAllocatedQuotaBytes: number;
  totalUsedBytes: number;
  totalFiles: number;
  activeShares: number;
}

interface AdminUserRow {
  id: string;
  email: string;
  fullName: string;
  role: 'admin' | 'user';
  isActive: boolean;
  storageQuotaBytes: number;
  usedBytes: number;
  fileCount: number;
  createdAt: string;
}

interface AdminFileRow {
  id: string;
  name: string;
  category: string;
  sizeBytes: number;
  isTrashed: boolean;
  createdAt: string;
  ownerName: string;
  ownerEmail: string;
}

interface AdminShareRow {
  id: string;
  itemType: string;
  itemName: string;
  ownerEmail: string;
  accessMode: string;
  permission: string;
  sharedWithEmail: string | null;
  expiresAt: string | null;
  createdAt: string;
}

interface AdminActivityRow {
  id: string;
  userName: string;
  userEmail: string;
  action: string;
  targetType: string;
  targetName: string | null;
  createdAt: string;
}

export function AdminPanel() {
  const { token, user: currentUser } = useAuth();
  const [tab, setTab] = useState<'users' | 'files' | 'shares' | 'activity'>('users');
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [files, setFiles] = useState<AdminFileRow[]>([]);
  const [shares, setShares] = useState<AdminShareRow[]>([]);
  const [logs, setLogs] = useState<AdminActivityRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Add user modal
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<'user' | 'admin'>('user');
  const [newQuotaGb, setNewQuotaGb] = useState('100');

  // Quota editing
  const [editingQuotaUserId, setEditingQuotaUserId] = useState<string | null>(null);
  const [quotaInputGb, setQuotaInputGb] = useState('100');

  const loadAll = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const [ov, us, fl, sh, ac] = await Promise.all([
        apiFetch<AdminOverview>('/api/admin/overview', {}, token),
        apiFetch<{ users: AdminUserRow[] }>('/api/admin/users', {}, token),
        apiFetch<{ files: AdminFileRow[] }>('/api/admin/files', {}, token),
        apiFetch<{ shares: AdminShareRow[] }>('/api/admin/shares', {}, token),
        apiFetch<{ logs: AdminActivityRow[] }>('/api/admin/activity', {}, token),
      ]);
      setOverview(ov);
      setUsers(us.users);
      setFiles(fl.files);
      setShares(sh.shares);
      setLogs(ac.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin telemetry');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  if (currentUser?.role !== 'admin') {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center">
        <Shield className="w-10 h-10 text-rose-500 mx-auto mb-3" />
        <h2 className="font-display font-semibold text-lg text-slate-900">
          Administrator Access Required
        </h2>
        <p className="text-sm text-slate-500 mt-1">
          Only authorized administrators can access system management controls.
        </p>
      </div>
    );
  }

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setError(null);
    try {
      const quotaBytes = Math.max(1, Number(newQuotaGb) || 100) * 1024 * 1024 * 1024;
      await apiFetch(
        '/api/admin/users',
        {
          method: 'POST',
          body: JSON.stringify({
            fullName: newName,
            email: newEmail,
            password: newPassword,
            role: newRole,
            storageQuotaBytes: quotaBytes,
          }),
        },
        token
      );
      setAddModalOpen(false);
      setNewName('');
      setNewEmail('');
      setNewPassword('');
      setNewQuotaGb('100');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create user');
    }
  };

  const toggleActive = async (u: AdminUserRow) => {
    if (!token) return;
    setError(null);
    try {
      await apiFetch(
        `/api/admin/users/${u.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ isActive: !u.isActive }),
        },
        token
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    }
  };

  const toggleRole = async (u: AdminUserRow) => {
    if (!token) return;
    const nextRole = u.role === 'admin' ? 'user' : 'admin';
    await apiFetch(
      `/api/admin/users/${u.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ role: nextRole }),
      },
      token
    );
    await loadAll();
  };

  const saveQuota = async (userId: string) => {
    if (!token) return;
    const bytes = Math.max(1, Number(quotaInputGb) || 100) * 1024 * 1024 * 1024;
    await apiFetch(
      `/api/admin/users/${userId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ storageQuotaBytes: bytes }),
      },
      token
    );
    setEditingQuotaUserId(null);
    await loadAll();
  };

  const revokeShare = async (shareId: string) => {
    if (!token) return;
    await apiFetch(`/api/shares/${shareId}`, { method: 'DELETE' }, token);
    await loadAll();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display font-bold text-2xl text-slate-900">Administrator Panel</h1>
          <p className="text-sm text-slate-500 mt-1">
            Manage users, 100 GB quotas, active sharing permissions, and audit activity
          </p>
        </div>

        <button
          type="button"
          onClick={() => setAddModalOpen(true)}
          className="h-10 px-4 rounded-xl bg-[#1D63DC] hover:bg-blue-700 text-white text-sm font-semibold flex items-center gap-2 self-start cursor-pointer"
        >
          <UserPlus className="w-4 h-4" />
          <span>Add User</span>
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
          {error}
        </div>
      )}

      {/* System Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-5">
          <div className="flex items-center justify-between text-slate-500 text-xs mb-2">
            <span>Registered Users</span>
            <Users className="w-4 h-4 text-[#1D63DC]" />
          </div>
          <p className="text-2xl font-display font-bold text-slate-900 tabular-nums">
            {overview?.totalUsers ?? 0}
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            {overview?.activeUsers ?? 0} active accounts
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5">
          <div className="flex items-center justify-between text-slate-500 text-xs mb-2">
            <span>System Storage Used</span>
            <HardDrive className="w-4 h-4 text-[#1D63DC]" />
          </div>
          <p className="text-2xl font-display font-bold text-slate-900 tabular-nums">
            {formatBytes(overview?.totalUsedBytes ?? 0)}
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            of {formatBytes(overview?.totalAllocatedQuotaBytes ?? 0, 0)} allocated
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5">
          <div className="flex items-center justify-between text-slate-500 text-xs mb-2">
            <span>Stored Files</span>
            <FileText className="w-4 h-4 text-[#1D63DC]" />
          </div>
          <p className="text-2xl font-display font-bold text-slate-900 tabular-nums">
            {overview?.totalFiles ?? 0}
          </p>
          <p className="text-xs text-slate-500 mt-1">Across all accounts</p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5">
          <div className="flex items-center justify-between text-slate-500 text-xs mb-2">
            <span>Active Shares</span>
            <Share2 className="w-4 h-4 text-[#1D63DC]" />
          </div>
          <p className="text-2xl font-display font-bold text-slate-900 tabular-nums">
            {overview?.activeShares ?? 0}
          </p>
          <p className="text-xs text-slate-500 mt-1">User & link permissions</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl w-fit overflow-x-auto max-w-full">
        {(
          [
            { id: 'users', label: `Users (${users.length})` },
            { id: 'files', label: `Uploaded Files (${files.length})` },
            { id: 'shares', label: `Sharing Permissions (${shares.length})` },
            { id: 'activity', label: 'User Activity' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
              tab === t.id
                ? 'bg-white text-[#1D63DC] shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading management data...</div>
        ) : tab === 'users' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                  <th className="py-3 px-4">User</th>
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Storage Used</th>
                  <th className="py-3 px-4">Quota</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <p className="font-medium text-slate-900">{u.fullName}</p>
                      <p className="text-xs text-slate-500">{u.email}</p>
                    </td>
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => toggleRole(u)}
                        disabled={u.id === currentUser.id}
                        className="text-xs font-medium text-slate-700 hover:text-[#1D63DC] capitalize disabled:opacity-60 cursor-pointer"
                        title="Click to toggle role"
                      >
                        {u.role}
                      </button>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <span
                        className={
                          u.isActive ? 'text-emerald-700 font-medium' : 'text-rose-600 font-medium'
                        }
                      >
                        {u.isActive ? 'Active' : 'Deactivated'}
                      </span>
                    </td>
                    <td className="py-3 px-4 tabular-nums text-xs text-slate-700">
                      {formatBytes(u.usedBytes)} · {u.fileCount} files
                    </td>
                    <td className="py-3 px-4 tabular-nums text-xs">
                      {editingQuotaUserId === u.id ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min={1}
                            value={quotaInputGb}
                            onChange={(e) => setQuotaInputGb(e.target.value)}
                            className="w-20 h-8 px-2 rounded-lg border border-slate-300 text-xs"
                          />
                          <span className="text-slate-500">GB</span>
                          <button
                            type="button"
                            onClick={() => saveQuota(u.id)}
                            className="p-1 text-emerald-600 hover:bg-emerald-50 rounded cursor-pointer"
                          >
                            <Check className="w-4 h-4" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingQuotaUserId(u.id);
                            setQuotaInputGb(
                              String(Math.round(u.storageQuotaBytes / (1024 * 1024 * 1024)))
                            );
                          }}
                          className="text-[#1D63DC] hover:underline font-medium cursor-pointer"
                        >
                          {formatBytes(u.storageQuotaBytes, 0)}
                        </button>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        disabled={u.id === currentUser.id}
                        onClick={() => toggleActive(u)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors disabled:opacity-40 cursor-pointer ${
                          u.isActive
                            ? 'border-rose-200 text-rose-600 hover:bg-rose-50'
                            : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                        }`}
                      >
                        {u.isActive ? 'Deactivate' : 'Activate'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : tab === 'files' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                  <th className="py-3 px-4">File Name</th>
                  <th className="py-3 px-4">Owner</th>
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4">Size</th>
                  <th className="py-3 px-4">Uploaded</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {files.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500 text-sm">
                      No files uploaded across the system yet.
                    </td>
                  </tr>
                ) : (
                  files.map((f) => (
                    <tr key={f.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-medium text-slate-900">
                        {f.name}
                        {f.isTrashed && (
                          <span className="ml-2 text-xs text-rose-600">(In Trash)</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        {f.ownerName} · {f.ownerEmail}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 capitalize">{f.category}</td>
                      <td className="py-3 px-4 text-xs tabular-nums text-slate-700">
                        {formatBytes(f.sizeBytes)}
                      </td>
                      <td className="py-3 px-4 text-xs tabular-nums text-slate-500">
                        {formatDateTime(f.createdAt)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : tab === 'shares' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                  <th className="py-3 px-4">Item</th>
                  <th className="py-3 px-4">Owner</th>
                  <th className="py-3 px-4">Target</th>
                  <th className="py-3 px-4">Permission</th>
                  <th className="py-3 px-4 text-right">Revoke</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shares.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500 text-sm">
                      No active shares.
                    </td>
                  </tr>
                ) : (
                  shares.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-medium text-slate-900">
                        {s.itemName} <span className="text-xs text-slate-400">({s.itemType})</span>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">{s.ownerEmail}</td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        {s.accessMode === 'anyone_with_link'
                          ? 'Public Link'
                          : s.sharedWithEmail || 'User'}
                      </td>
                      <td className="py-3 px-4 text-xs capitalize text-slate-700">
                        {s.permission}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => revokeShare(s.id)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                          title="Revoke permission"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {logs.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">No activity logged yet.</div>
            ) : (
              logs.map((log) => (
                <div key={log.id} className="px-5 py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm text-slate-900 truncate">
                      <span className="font-semibold">{log.userName}</span>{' '}
                      <span className="text-slate-600">
                        {log.action.replace(/_/g, ' ')}
                      </span>
                      {log.targetName ? ` · ${log.targetName}` : ''}
                    </p>
                    <p className="text-xs text-slate-400">{log.userEmail}</p>
                  </div>
                  <span className="text-xs text-slate-500 tabular-nums shrink-0">
                    {formatDateTime(log.createdAt)}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* Add User Modal */}
      {addModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <h2 className="font-display font-semibold text-base text-slate-900">
                Add Registered User
              </h2>
              <button
                type="button"
                onClick={() => setAddModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateUser} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm outline-none focus:border-[#1D63DC]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Email</label>
                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm outline-none focus:border-[#1D63DC]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Temporary Password (min 8 chars)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm outline-none focus:border-[#1D63DC]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Role</label>
                  <select
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value as 'user' | 'admin')}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm bg-white outline-none"
                  >
                    <option value="user">User</option>
                    <option value="admin">Admin</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Quota (GB)
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={newQuotaGb}
                    onChange={(e) => setNewQuotaGb(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm outline-none focus:border-[#1D63DC]"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAddModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-sm font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#1D63DC] text-white text-sm font-semibold cursor-pointer"
                >
                  Create User
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
