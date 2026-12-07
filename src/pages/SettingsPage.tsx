import React, { useState } from 'react';
import { Save, Lock, UserCheck } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { apiFetch } from '../services/api';
import type { UserProfile, UserSettings } from '../types/drive';

export function SettingsPage() {
  const { token, user, settings, setUser, setSettings } = useAuth();

  const [fullName, setFullName] = useState(user?.fullName || '');
  const [avatarUrl, setAvatarUrl] = useState(user?.avatarUrl || '');
  const [profileMsg, setProfileMsg] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwMsg, setPwMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [savingPw, setSavingPw] = useState(false);

  const [defaultView, setDefaultView] = useState<'grid' | 'list'>(
    settings?.defaultView || 'grid'
  );
  const [uploadConcurrency, setUploadConcurrency] = useState(settings?.uploadConcurrency || 3);
  const [chunkSizeMb, setChunkSizeMb] = useState(settings?.chunkSizeMb || 6);
  const [notifyOnShare, setNotifyOnShare] = useState(settings?.notifyOnShare ?? true);
  const [notifyOnQuotaWarning, setNotifyOnQuotaWarning] = useState(
    settings?.notifyOnQuotaWarning ?? true
  );
  const [prefMsg, setPrefMsg] = useState<string | null>(null);
  const [savingPref, setSavingPref] = useState(false);

  const handleProfileSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setSavingProfile(true);
    setProfileMsg(null);
    try {
      const res = await apiFetch<{ user: UserProfile }>(
        '/api/auth/profile',
        {
          method: 'PATCH',
          body: JSON.stringify({
            fullName: fullName.trim(),
            avatarUrl: avatarUrl.trim() || null,
          }),
        },
        token
      );
      setUser(res.user);
      setProfileMsg('Profile saved.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setSavingPw(true);
    setPwMsg(null);
    try {
      await apiFetch(
        '/api/auth/change-password',
        {
          method: 'POST',
          body: JSON.stringify({ currentPassword, newPassword }),
        },
        token
      );
      setCurrentPassword('');
      setNewPassword('');
      setPwMsg({ type: 'ok', text: 'Password updated successfully.' });
    } catch (err) {
      setPwMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to update password',
      });
    } finally {
      setSavingPw(false);
    }
  };

  const handleSavePrefs = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setSavingPref(true);
    setPrefMsg(null);
    try {
      const res = await apiFetch<{ settings: UserSettings }>(
        '/api/settings',
        {
          method: 'PATCH',
          body: JSON.stringify({
            defaultView,
            sortBy: settings?.sortBy || 'updated_at',
            sortOrder: settings?.sortOrder || 'desc',
            uploadConcurrency,
            chunkSizeMb,
            notifyOnShare,
            notifyOnQuotaWarning,
          }),
        },
        token
      );
      setSettings(res.settings);
      setPrefMsg('Upload & drive preferences saved.');
    } finally {
      setSavingPref(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="font-display font-bold text-2xl text-slate-900">Settings</h1>
        <p className="text-sm text-slate-500 mt-1">
          Manage your account profile, password, and resumable upload performance
        </p>
      </div>

      {/* Profile */}
      <form
        onSubmit={handleProfileSave}
        className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4"
      >
        <div className="flex items-center gap-2 text-slate-900 font-display font-semibold text-base">
          <UserCheck className="w-4 h-4 text-[#1D63DC]" />
          <h2>Profile Information</h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Full Name</label>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm focus:border-[#1D63DC] outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Email</label>
            <input
              type="email"
              disabled
              value={user?.email || ''}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-500"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
            Avatar Image URL (optional)
          </label>
          <input
            type="text"
            value={avatarUrl}
            onChange={(e) => setAvatarUrl(e.target.value)}
            placeholder="https://..."
            className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm focus:border-[#1D63DC] outline-none"
          />
        </div>

        <div className="flex items-center justify-between pt-1">
          <span className="text-xs text-emerald-700">{profileMsg}</span>
          <button
            type="submit"
            disabled={savingProfile}
            className="px-4 py-2 rounded-xl bg-[#1D63DC] hover:bg-blue-700 text-white text-sm font-semibold flex items-center gap-2 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>{savingProfile ? 'Saving...' : 'Save Profile'}</span>
          </button>
        </div>
      </form>

      {/* Upload & Workspace Preferences */}
      <form
        onSubmit={handleSavePrefs}
        className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4"
      >
        <h2 className="font-display font-semibold text-base text-slate-900">
          Drive & Upload Engine Settings
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Default Layout
            </label>
            <select
              value={defaultView}
              onChange={(e) => setDefaultView(e.target.value as 'grid' | 'list')}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm bg-white outline-none"
            >
              <option value="grid">Grid View</option>
              <option value="list">List View</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Concurrent Uploads
            </label>
            <select
              value={uploadConcurrency}
              onChange={(e) => setUploadConcurrency(Number(e.target.value))}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm bg-white outline-none"
            >
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>
                  {n} simultaneous
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              TUS Chunk Size
            </label>
            <select
              value={chunkSizeMb}
              onChange={(e) => setChunkSizeMb(Number(e.target.value))}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm bg-white outline-none"
            >
              <option value={4}>4 MB chunks</option>
              <option value={6}>6 MB chunks (Recommended)</option>
              <option value={8}>8 MB chunks</option>
              <option value={16}>16 MB chunks</option>
            </select>
          </div>
        </div>

        <div className="space-y-2 pt-1">
          <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={notifyOnShare}
              onChange={(e) => setNotifyOnShare(e.target.checked)}
              className="rounded border-slate-300 text-[#1D63DC]"
            />
            <span>Notify me when files or folders are shared with me</span>
          </label>
          <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={notifyOnQuotaWarning}
              onChange={(e) => setNotifyOnQuotaWarning(e.target.checked)}
              className="rounded border-slate-300 text-[#1D63DC]"
            />
            <span>Warn me when storage usage exceeds 85%</span>
          </label>
        </div>

        <div className="flex items-center justify-between pt-1">
          <span className="text-xs text-emerald-700">{prefMsg}</span>
          <button
            type="submit"
            disabled={savingPref}
            className="px-4 py-2 rounded-xl bg-[#1D63DC] hover:bg-blue-700 text-white text-sm font-semibold flex items-center gap-2 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>{savingPref ? 'Saving...' : 'Save Preferences'}</span>
          </button>
        </div>
      </form>

      {/* Change Password */}
      <form
        onSubmit={handlePasswordChange}
        className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4"
      >
        <div className="flex items-center gap-2 text-slate-900 font-display font-semibold text-base">
          <Lock className="w-4 h-4 text-[#1D63DC]" />
          <h2>Change Password</h2>
        </div>

        {pwMsg && (
          <div
            className={`p-3 rounded-xl text-xs border ${
              pwMsg.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                : 'bg-rose-50 border-rose-200 text-rose-700'
            }`}
          >
            {pwMsg.text}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Current Password
            </label>
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm focus:border-[#1D63DC] outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              New Password (min 8 chars)
            </label>
            <input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm focus:border-[#1D63DC] outline-none"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingPw}
            className="px-4 py-2 rounded-xl border border-slate-300 hover:bg-slate-50 text-slate-800 text-sm font-semibold cursor-pointer"
          >
            {savingPw ? 'Updating...' : 'Update Password'}
          </button>
        </div>
      </form>
    </div>
  );
}
