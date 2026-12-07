import React, { useState, useRef, useEffect } from 'react';
import {
  HardDrive,
  Users,
  Clock,
  Star,
  Trash2,
  Database,
  Settings,
  ShieldCheck,
  Upload,
  FolderUp,
  FolderPlus,
  Plus,
  X,
} from 'lucide-react';
import type { NavSection, StorageUsage, UserProfile } from '../types/drive';
import { formatBytes } from '../utils/format';

interface SidebarProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  user: UserProfile;
  storage: StorageUsage | null;
  onUploadFilesClick: () => void;
  onUploadFolderClick: () => void;
  onNewFolderClick: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  activeSection,
  onSelectSection,
  user,
  storage,
  onUploadFilesClick,
  onUploadFolderClick,
  onNewFolderClick,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setNewMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const navItems: Array<{
    id: NavSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'my-drive', label: 'My Drive', icon: HardDrive },
    { id: 'shared', label: 'Shared with me', icon: Users },
    { id: 'recent', label: 'Recent', icon: Clock },
    { id: 'starred', label: 'Starred', icon: Star },
    { id: 'trash', label: 'Trash', icon: Trash2 },
    { id: 'storage', label: 'Storage', icon: Database },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  if (user.role === 'admin') {
    navItems.push({ id: 'admin', label: 'Admin Panel', icon: ShieldCheck });
  }

  const usedBytes = storage?.usedBytes ?? 0;
  const quotaBytes = storage?.quotaBytes ?? user.storageQuotaBytes;
  const usedPct = quotaBytes > 0 ? Math.min(100, (usedBytes / quotaBytes) * 100) : 0;

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#1D63DC] text-white lg:rounded-tr-[28px] select-none">
      {/* Mobile Header inside drawer */}
      <div className="flex items-center justify-between px-5 pt-5 pb-2 lg:hidden">
        <span className="font-display font-semibold text-base tracking-tight">MY CLOUD DRIVE</span>
        <button
          onClick={onCloseMobile}
          className="p-2 rounded-lg text-white/80 hover:text-white hover:bg-white/10"
          aria-label="Close navigation menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Primary Upload / New Button */}
      <div className="px-5 pt-6 pb-4 relative" ref={menuRef}>
        <button
          type="button"
          onClick={() => setNewMenuOpen((v) => !v)}
          className="w-full flex items-center justify-center gap-2 bg-white text-[#1D63DC] hover:bg-blue-50 font-semibold text-sm py-3 px-4 rounded-full shadow-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4 stroke-[2.5]" />
          <span>Upload New Files</span>
        </button>

        {newMenuOpen && (
          <div className="absolute left-5 right-5 top-[74px] z-30 bg-white text-slate-800 rounded-xl shadow-lg border border-slate-200 py-1.5">
            <button
              type="button"
              onClick={() => {
                setNewMenuOpen(false);
                onUploadFilesClick();
                onCloseMobile();
              }}
              className="w-full flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-blue-50 text-left transition-colors"
            >
              <Upload className="w-4 h-4 text-[#1D63DC]" />
              <span>Upload Files</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setNewMenuOpen(false);
                onUploadFolderClick();
                onCloseMobile();
              }}
              className="w-full flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-blue-50 text-left transition-colors"
            >
              <FolderUp className="w-4 h-4 text-[#1D63DC]" />
              <span>Upload Folder</span>
            </button>
            <div className="my-1 border-t border-slate-100" />
            <button
              type="button"
              onClick={() => {
                setNewMenuOpen(false);
                onNewFolderClick();
                onCloseMobile();
              }}
              className="w-full flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-blue-50 text-left transition-colors"
            >
              <FolderPlus className="w-4 h-4 text-[#1D63DC]" />
              <span>Create Folder</span>
            </button>
          </div>
        )}
      </div>

      {/* Navigation Links */}
      <nav className="flex-1 px-3 py-2 space-y-1 overflow-y-auto" aria-label="Primary Sidebar">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectSection(item.id);
                onCloseMobile();
              }}
              className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-white/20 text-white font-semibold'
                  : 'text-white/85 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Bottom Real Storage Quota Meter */}
      <div className="p-5 mt-auto border-t border-white/15">
        <div className="flex items-center justify-between text-xs font-medium text-white/90 mb-2">
          <span className="flex items-center gap-1.5">
            <Database className="w-3.5 h-3.5" />
            Storage
          </span>
          <span className="tabular-nums">{usedPct.toFixed(1)}%</span>
        </div>

        <div className="w-full h-1.5 bg-white/25 rounded-full overflow-hidden mb-2">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              usedPct > 90 ? 'bg-amber-300' : 'bg-white'
            }`}
            style={{ width: `${Math.max(usedBytes > 0 ? 2 : 0, usedPct)}%` }}
          />
        </div>

        <p className="text-xs text-white/85 tabular-nums mb-3">
          {formatBytes(usedBytes)} of {formatBytes(quotaBytes, 0)} used
        </p>

        <button
          type="button"
          onClick={() => {
            onSelectSection('storage');
            onCloseMobile();
          }}
          className="text-xs font-semibold text-white hover:underline cursor-pointer"
        >
          Manage Storage
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Fixed Sidebar */}
      <aside className="hidden lg:block w-[252px] shrink-0 h-[calc(100vh-64px)] sticky top-16">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative w-72 max-w-[85vw] h-full z-10 shadow-xl">
            {sidebarContent}
          </div>
        </div>
      )}
    </>
  );
}
