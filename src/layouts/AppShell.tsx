import React, { useState, useRef } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useUpload } from '../contexts/UploadContext';
import { TopBar } from '../components/TopBar';
import { Sidebar } from '../components/Sidebar';
import { UploadPanel } from '../components/UploadPanel';
import { HelpModal } from '../components/HelpModal';
import { DriveDashboard } from '../pages/DriveDashboard';
import { StoragePage } from '../pages/StoragePage';
import { SettingsPage } from '../pages/SettingsPage';
import { AdminPanel } from '../pages/AdminPanel';
import type { NavSection } from '../types/drive';

export function AppShell() {
  const { user, storage } = useAuth();
  const { enqueueFiles } = useUpload();

  const [section, setSection] = useState<NavSection>('my-drive');
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [newFolderTrigger, setNewFolderTrigger] = useState(0);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  if (!user) return null;

  const handleSelectSection = (next: NavSection) => {
    setSection(next);
    if (next !== 'my-drive' && next !== 'shared') {
      setCurrentFolderId(null);
    } else if (next === 'my-drive') {
      setCurrentFolderId(null);
    }
  };

  const handleFilesSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files;
    if (!list || list.length === 0) return;
    const items = Array.from(list).map((file) => ({
      file,
      relativePath: file.webkitRelativePath || file.name,
    }));
    enqueueFiles(items, section === 'my-drive' ? currentFolderId : null);
    e.target.value = '';
  };

  return (
    <div className="min-h-screen bg-white text-slate-900 flex flex-col">
      <TopBar
        user={user}
        searchQuery={searchQuery}
        onSearchChange={(q) => {
          setSearchQuery(q);
          if (
            q.trim() &&
            section !== 'my-drive' &&
            section !== 'shared' &&
            section !== 'recent' &&
            section !== 'starred' &&
            section !== 'trash'
          ) {
            setSection('my-drive');
          }
        }}
        onNavigate={handleSelectSection}
        onOpenMobileMenu={() => setMobileMenuOpen(true)}
        onOpenHelp={() => setHelpOpen(true)}
      />

      <div className="flex flex-1">
        <Sidebar
          activeSection={section}
          onSelectSection={handleSelectSection}
          user={user}
          storage={storage}
          onUploadFilesClick={() => fileInputRef.current?.click()}
          onUploadFolderClick={() => folderInputRef.current?.click()}
          onNewFolderClick={() => {
            if (section !== 'my-drive') setSection('my-drive');
            setNewFolderTrigger((n) => n + 1);
          }}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
        />

        <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 bg-white">
          {section === 'storage' ? (
            <StoragePage />
          ) : section === 'settings' ? (
            <SettingsPage />
          ) : section === 'admin' ? (
            <AdminPanel />
          ) : (
            <DriveDashboard
              section={section}
              currentFolderId={currentFolderId}
              onFolderChange={setCurrentFolderId}
              searchQuery={searchQuery}
              onTriggerUploadFiles={() => fileInputRef.current?.click()}
              onTriggerUploadFolder={() => folderInputRef.current?.click()}
              newFolderTrigger={newFolderTrigger}
            />
          )}
        </main>
      </div>

      {/* Hidden File & Folder Pickers */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        onChange={handleFilesSelected}
        className="hidden"
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        webkitdirectory=""
        onChange={handleFilesSelected}
        className="hidden"
      />

      <UploadPanel />
      {helpOpen && <HelpModal onClose={() => setHelpOpen(false)} />}
    </div>
  );
}
