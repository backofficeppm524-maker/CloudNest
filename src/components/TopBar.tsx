import React, { useState, useRef, useEffect } from 'react';
import {
  Search,
  Bell,
  HelpCircle,
  Settings,
  Menu,
  X,
  LogOut,
  ShieldCheck,
  User,
  Cloud,
} from 'lucide-react';
import type { NavSection, UserProfile } from '../types/drive';
import { formatDateTime } from '../utils/format';
import { apiFetch } from '../services/api';
import { useAuth } from '../contexts/AuthContext';

interface TopBarProps {
  user: UserProfile;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onNavigate: (section: NavSection) => void;
  onOpenMobileMenu: () => void;
  onOpenHelp: () => void;
}

interface NotificationPayload {
  activity: Array<{
    id: string;
    action: string;
    targetType: string;
    targetName: string | null;
    createdAt: string;
  }>;
  incomingShares: Array<{
    id: string;
    itemType: string;
    ownerName: string;
    itemName: string;
    createdAt: string;
  }>;
}

const DEFAULT_AVATAR = '/src/assets/images/cloud_drive_emblem_1796655295998.jpg';

export function TopBar({
  user,
  searchQuery,
  onSearchChange,
  onNavigate,
  onOpenMobileMenu,
  onOpenHelp,
}: TopBarProps) {
  const { token, logout } = useAuth();
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationPayload | null>(null);
  const [avatarError, setAvatarError] = useState(false);

  const notifRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const toggleNotifications = async () => {
    const next = !notifOpen;
    setNotifOpen(next);
    if (next && token) {
      try {
        const data = await apiFetch<NotificationPayload>('/api/notifications', {}, token);
        setNotifications(data);
      } catch {
        // ignore
      }
    }
  };

  return (
    <header className="h-16 bg-white border-b border-slate-200/80 px-4 lg:px-6 flex items-center justify-between gap-4 sticky top-0 z-30">
      {/* Left: Hamburger + MY CLOUD DRIVE Brand */}
      <div className="flex items-center gap-3 shrink-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          className="lg:hidden p-2 -ml-1 rounded-lg text-slate-600 hover:bg-slate-100"
          aria-label="Open menu"
        >
          <Menu className="w-5 h-5" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('my-drive')}
          className="flex items-center gap-2.5 text-left cursor-pointer whitespace-nowrap shrink-0"
        >
          <div className="w-8 h-8 rounded-lg bg-[#1D63DC] flex items-center justify-center text-white shrink-0">
            <Cloud className="w-4 h-4" />
          </div>
          <span className="font-display font-bold text-base sm:text-lg tracking-tight text-slate-900">
            MY CLOUD DRIVE
          </span>
        </button>
      </div>

      {/* Center: Global Search Bar */}
      <div className="flex-1 max-w-xl mx-2">
        <div className="relative flex items-center">
          <Search className="w-4 h-4 text-slate-400 absolute left-4 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search files, folders, extensions..."
            className="w-full h-10 pl-10 pr-9 rounded-full bg-slate-100 hover:bg-slate-200/60 focus:bg-white border border-transparent focus:border-[#1D63DC] text-sm text-slate-900 placeholder:text-slate-500 outline-none transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              className="absolute right-3 p-1 rounded-full text-slate-400 hover:text-slate-600"
              aria-label="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Right: Notifications, Help, Settings, Profile */}
      <div className="flex items-center gap-1 sm:gap-2 shrink-0">
        <div className="relative" ref={notifRef}>
          <button
            type="button"
            onClick={toggleNotifications}
            className="p-2.5 rounded-full text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer"
            aria-label="Notifications"
            title="Notifications"
          >
            <Bell className="w-4 h-4" />
          </button>

          {notifOpen && (
            <div className="absolute right-0 mt-2 w-80 bg-white rounded-xl border border-slate-200 shadow-lg py-3 z-40">
              <div className="px-4 pb-2 border-b border-slate-100 flex items-center justify-between">
                <span className="font-display font-semibold text-sm text-slate-900">
                  Notifications & Activity
                </span>
              </div>
              <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                {!notifications ? (
                  <div className="px-4 py-6 text-center text-xs text-slate-500">
                    Loading recent activity...
                  </div>
                ) : notifications.incomingShares.length === 0 &&
                  notifications.activity.length === 0 ? (
                  <div className="px-4 py-6 text-center text-xs text-slate-500">
                    No notifications yet.
                  </div>
                ) : (
                  <>
                    {notifications.incomingShares.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => {
                          setNotifOpen(false);
                          onNavigate('shared');
                        }}
                        className="w-full text-left px-4 py-2.5 hover:bg-blue-50/60 transition-colors"
                      >
                        <p className="text-xs font-medium text-slate-900 truncate">
                          {s.ownerName} shared {s.itemName}
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {formatDateTime(s.createdAt)}
                        </p>
                      </button>
                    ))}
                    {notifications.activity.slice(0, 8).map((a) => (
                      <div key={a.id} className="px-4 py-2.5">
                        <p className="text-xs text-slate-800 truncate">
                          <span className="font-medium capitalize">
                            {a.action.replace(/_/g, ' ')}
                          </span>
                          {a.targetName ? ` · ${a.targetName}` : ''}
                        </p>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          {formatDateTime(a.createdAt)}
                        </p>
                      </div>
                    ))}
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenHelp}
          className="hidden sm:inline-flex p-2.5 rounded-full text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer"
          aria-label="Help"
          title="Help & Shortcuts"
        >
          <HelpCircle className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('settings')}
          className="hidden sm:inline-flex p-2.5 rounded-full text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer"
          aria-label="Settings"
          title="Settings"
        >
          <Settings className="w-4 h-4" />
        </button>

        <div className="relative pl-1" ref={profileRef}>
          <button
            type="button"
            onClick={() => setProfileOpen((v) => !v)}
            className="flex items-center gap-2.5 py-1 px-1.5 rounded-full hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <span className="hidden md:inline text-sm font-medium text-slate-700 max-w-[140px] truncate">
              {user.fullName}
            </span>
            {!avatarError ? (
              <img
                src={user.avatarUrl || DEFAULT_AVATAR}
                alt={user.fullName}
                referrerPolicy="no-referrer"
                onError={() => setAvatarError(true)}
                className="w-8 h-8 rounded-full object-cover border border-slate-200"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-[#1D63DC] text-white text-xs font-semibold flex items-center justify-center">
                {user.fullName.slice(0, 2).toUpperCase()}
              </div>
            )}
          </button>

          {profileOpen && (
            <div className="absolute right-0 mt-2 w-60 bg-white rounded-xl border border-slate-200 shadow-lg py-2 z-40">
              <div className="px-4 py-2 border-b border-slate-100">
                <p className="text-sm font-semibold text-slate-900 truncate">{user.fullName}</p>
                <p className="text-xs text-slate-500 truncate">{user.email}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setProfileOpen(false);
                  onNavigate('settings');
                }}
                className="w-full flex items-center gap-2.5 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50 text-left"
              >
                <User className="w-4 h-4 text-slate-500" />
                <span>Account & Settings</span>
              </button>
              {user.role === 'admin' && (
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen(false);
                    onNavigate('admin');
                  }}
                  className="w-full flex items-center gap-2.5 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50 text-left"
                >
                  <ShieldCheck className="w-4 h-4 text-[#1D63DC]" />
                  <span>Admin Panel</span>
                </button>
              )}
              <div className="my-1 border-t border-slate-100" />
              <button
                type="button"
                onClick={() => {
                  setProfileOpen(false);
                  logout();
                }}
                className="w-full flex items-center gap-2.5 px-4 py-2 text-sm text-rose-600 hover:bg-rose-50 text-left"
              >
                <LogOut className="w-4 h-4" />
                <span>Sign Out</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
