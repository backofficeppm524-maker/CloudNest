import React, { useEffect, useState, useCallback } from 'react';
import {
  LayoutGrid,
  List,
  FolderPlus,
  Upload,
  FolderUp,
  MoreVertical,
  Star,
  Download,
  Share2,
  Pencil,
  FolderInput,
  Copy,
  Trash2,
  RotateCcw,
  Archive,
  Eye,
  ArrowUpDown,
  UploadCloud,
  CheckSquare,
  Square,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useUpload } from '../contexts/UploadContext';
import { apiFetch, apiUrl, downloadBlobPost } from '../services/api';
import type {
  BreadcrumbItem,
  DriveFile,
  DriveFolder,
  NavSection,
  StorageUsage,
} from '../types/drive';
import { extractDroppedFiles, formatBytes, formatDate } from '../utils/format';
import { Breadcrumbs } from '../components/Breadcrumbs';
import { FileTypeIcon, FolderTypeIcon } from '../components/FileIcon';
import { FileThumbnail } from '../components/FileThumbnail';
import { PreviewModal } from '../components/PreviewModal';
import { ShareModal } from '../components/ShareModal';
import { FolderPickerModal } from '../components/FolderPickerModal';

interface DriveDashboardProps {
  section: Extract<NavSection, 'my-drive' | 'shared' | 'recent' | 'starred' | 'trash'>;
  currentFolderId: string | null;
  onFolderChange: (folderId: string | null) => void;
  searchQuery: string;
  onTriggerUploadFiles: () => void;
  onTriggerUploadFolder: () => void;
  newFolderTrigger: number;
}

interface DriveItemsResponse {
  folders: DriveFolder[];
  files: DriveFile[];
  breadcrumbs: BreadcrumbItem[];
  quickFolders: DriveFolder[];
  suggestedFiles: DriveFile[];
  storage: StorageUsage;
  hasMore?: boolean;
}

export function DriveDashboard({
  section,
  currentFolderId,
  onFolderChange,
  searchQuery,
  onTriggerUploadFiles,
  onTriggerUploadFolder,
  newFolderTrigger,
}: DriveDashboardProps) {
  const { token, user, settings, setStorage } = useAuth();
  const { enqueueFiles, uploadVersion } = useUpload();

  const [viewMode, setViewMode] = useState<'grid' | 'list'>(settings?.defaultView || 'list');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [modifiedFilter, setModifiedFilter] = useState<string>('any');
  const [sortBy, setSortBy] = useState<string>(settings?.sortBy || 'updated_at');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>(settings?.sortOrder || 'desc');

  const [folders, setFolders] = useState<DriveFolder[]>([]);
  const [files, setFiles] = useState<DriveFile[]>([]);
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([{ id: null, name: 'My Drive' }]);
  const [quickFolders, setQuickFolders] = useState<DriveFolder[]>([]);
  const [suggestedFiles, setSuggestedFiles] = useState<DriveFile[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Selection state
  const [selectedFileIds, setSelectedFileIds] = useState<Set<string>>(new Set());
  const [selectedFolderIds, setSelectedFolderIds] = useState<Set<string>>(new Set());

  // Drag and drop state
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  // Modals & menus
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<DriveFile | null>(null);
  const [shareTarget, setShareTarget] = useState<{
    itemType: 'file' | 'folder';
    itemId: string;
    itemName: string;
  } | null>(null);
  const [moveTarget, setMoveTarget] = useState<{
    mode: 'move' | 'copy';
    fileIds: string[];
    folderIds: string[];
  } | null>(null);

  // New folder / Rename / Empty trash dialogs
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renameTarget, setRenameTarget] = useState<{
    type: 'file' | 'folder';
    id: string;
    name: string;
  } | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmEmptyTrash, setConfirmEmptyTrash] = useState(false);

  useEffect(() => {
    if (newFolderTrigger > 0) {
      setNewFolderName('');
      setNewFolderOpen(true);
    }
  }, [newFolderTrigger]);

  useEffect(() => {
    const closeMenus = () => setOpenMenuKey(null);
    window.addEventListener('click', closeMenus);
    return () => window.removeEventListener('click', closeMenus);
  }, []);

  const fetchItems = useCallback(
    async (targetPage = 1, append = false) => {
      if (!token) return;
      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const params = new URLSearchParams({
          section,
          sortBy,
          sortOrder,
          category: categoryFilter,
          modified: modifiedFilter,
          page: String(targetPage),
          limit: '60',
        });
        if (currentFolderId) params.set('folderId', currentFolderId);
        if (searchQuery.trim()) params.set('search', searchQuery.trim());

        const res = await apiFetch<DriveItemsResponse>(
          `/api/drive/items?${params.toString()}`,
          {},
          token
        );
        if (append) {
          setFiles((prev) => [...prev, ...res.files]);
        } else {
          setFolders(res.folders);
          setFiles(res.files);
          setSelectedFileIds(new Set());
          setSelectedFolderIds(new Set());
        }
        setPage(targetPage);
        setHasMore(Boolean(res.hasMore));
        setBreadcrumbs(res.breadcrumbs);
        setQuickFolders(res.quickFolders);
        setSuggestedFiles(res.suggestedFiles);
        setStorage(res.storage);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load items');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [
      token,
      section,
      currentFolderId,
      searchQuery,
      categoryFilter,
      modifiedFilter,
      sortBy,
      sortOrder,
      setStorage,
    ]
  );

  useEffect(() => {
    fetchItems(1, false);
  }, [fetchItems, uploadVersion]);

  const handleDragOver = (e: React.DragEvent) => {
    if (section === 'trash') return;
    e.preventDefault();
    setIsDraggingOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsDraggingOver(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingOver(false);
    if (section === 'trash') return;
    const dropped = await extractDroppedFiles(e.dataTransfer);
    if (dropped.length > 0) {
      enqueueFiles(dropped, section === 'my-drive' ? currentFolderId : null);
    }
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !newFolderName.trim()) return;
    setError(null);
    try {
      await apiFetch(
        '/api/folders',
        {
          method: 'POST',
          body: JSON.stringify({
            name: newFolderName.trim(),
            parentId: section === 'my-drive' ? currentFolderId : null,
          }),
        },
        token
      );
      setNewFolderOpen(false);
      setNewFolderName('');
      await fetchItems(1, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create folder');
    }
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !renameTarget || !renameValue.trim()) return;
    setError(null);
    try {
      const endpoint =
        renameTarget.type === 'folder'
          ? `/api/folders/${renameTarget.id}`
          : `/api/files/${renameTarget.id}`;
      await apiFetch(
        endpoint,
        {
          method: 'PATCH',
          body: JSON.stringify({ name: renameValue.trim() }),
        },
        token
      );
      setRenameTarget(null);
      await fetchItems(1, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rename item');
    }
  };

  const handleDownloadFile = async (file: DriveFile) => {
    if (!token) return;
    setError(null);
    try {
      const res = await apiFetch<{ url: string }>(
        `/api/files/${file.id}/signed-url`,
        { method: 'POST', body: JSON.stringify({ download: true }) },
        token
      );
      const link = document.createElement('a');
      link.href = apiUrl(res.url);
      link.download = file.name;
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Download failed');
    }
  };

  const handleDownloadZip = async (
    fIds: string[],
    dIds: string[],
    archiveName = 'MyCloudDrive-Archive.zip'
  ) => {
    if (!token || (fIds.length === 0 && dIds.length === 0)) return;
    setError(null);
    try {
      await downloadBlobPost(
        '/api/drive/download-zip',
        { fileIds: fIds, folderIds: dIds },
        token,
        archiveName
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ZIP download failed');
    }
  };

  const toggleStar = async (type: 'file' | 'folder', id: string) => {
    if (!token) return;
    try {
      await apiFetch(
        `/api/${type === 'folder' ? 'folders' : 'files'}/${id}/star`,
        { method: 'POST' },
        token
      );
      await fetchItems(1, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update star');
    }
  };

  const trashItem = async (type: 'file' | 'folder', id: string) => {
    if (!token) return;
    try {
      await apiFetch(
        `/api/${type === 'folder' ? 'folders' : 'files'}/${id}/trash`,
        { method: 'POST' },
        token
      );
      await fetchItems(1, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to move item to trash');
    }
  };

  const restoreItem = async (type: 'file' | 'folder', id: string) => {
    if (!token) return;
    try {
      await apiFetch(
        `/api/${type === 'folder' ? 'folders' : 'files'}/${id}/restore`,
        { method: 'POST' },
        token
      );
      await fetchItems(1, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to restore item');
    }
  };

  const deleteForever = async (type: 'file' | 'folder', id: string) => {
    if (!token) return;
    try {
      await apiFetch(
        `/api/${type === 'folder' ? 'folders' : 'files'}/${id}`,
        { method: 'DELETE' },
        token
      );
      await fetchItems(1, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete item');
    }
  };

  const handleBulkAction = useCallback(
    async (action: 'trash' | 'restore' | 'delete' | 'star') => {
      if (!token) return;
      setError(null);
      try {
        await apiFetch(
          '/api/drive/bulk',
          {
            method: 'POST',
            body: JSON.stringify({
              action,
              fileIds: Array.from(selectedFileIds),
              folderIds: Array.from(selectedFolderIds),
            }),
          },
          token
        );
        await fetchItems(1, false);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Bulk operation failed');
      }
    },
    [token, selectedFileIds, selectedFolderIds, fetchItems]
  );

  const handleEmptyTrash = async () => {
    if (!token) return;
    try {
      await apiFetch('/api/drive/trash', { method: 'DELETE' }, token);
      setConfirmEmptyTrash(false);
      await fetchItems(1, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to empty trash');
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (inInput) return;

      if (e.key === 'Escape') {
        setSelectedFileIds(new Set());
        setSelectedFolderIds(new Set());
        setOpenMenuKey(null);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setSelectedFileIds(new Set(files.map((f) => f.id)));
        setSelectedFolderIds(new Set(folders.map((f) => f.id)));
      } else if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        (selectedFileIds.size > 0 || selectedFolderIds.size > 0) &&
        section !== 'trash' &&
        section !== 'shared'
      ) {
        e.preventDefault();
        handleBulkAction('trash');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [files, folders, selectedFileIds, selectedFolderIds, section, handleBulkAction]);

  const toggleSelectFile = (id: string) => {
    setSelectedFileIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectFolder = (id: string) => {
    setSelectedFolderIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const totalSelected = selectedFileIds.size + selectedFolderIds.size;

  const sectionTitles: Record<DriveDashboardProps['section'], string> = {
    'my-drive': 'My Drive',
    shared: 'Shared with me',
    recent: 'Recent Files',
    starred: 'Starred',
    trash: 'Trash',
  };

  const filterChips = [
    { id: 'all', label: 'All' },
    { id: 'document', label: 'Documents' },
    { id: 'image', label: 'Images' },
    { id: 'video', label: 'Videos' },
    { id: 'audio', label: 'Audio' },
    { id: 'pdf', label: 'PDFs' },
    { id: 'archive', label: 'Archives' },
    { id: 'other', label: 'Other' },
  ];

  const isFiltering =
    Boolean(searchQuery.trim()) || categoryFilter !== 'all' || modifiedFilter !== 'any';

  return (
    <div
      className="relative min-h-[calc(100vh-110px)] space-y-6"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Drag & Drop Upload Overlay */}
      {isDraggingOver && (
        <div className="fixed inset-0 z-40 bg-blue-600/15 backdrop-blur-[1px] border-4 border-dashed border-[#1D63DC] m-3 rounded-3xl flex items-center justify-center pointer-events-none">
          <div className="bg-white px-8 py-6 rounded-2xl shadow-xl text-center">
            <UploadCloud className="w-10 h-10 text-[#1D63DC] mx-auto mb-2" />
            <p className="font-display font-bold text-base text-slate-900">
              Drop files or folders to upload
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Directory structure is preserved automatically
            </p>
          </div>
        </div>
      )}

      {/* Header: Welcome / Breadcrumbs + Actions + View Switcher */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          {section === 'my-drive' && !currentFolderId && !isFiltering ? (
            <div>
              <h1 className="font-display font-bold text-2xl text-slate-900">
                Welcome back, {user?.fullName.split(' ')[0]}
              </h1>
              <p className="text-sm text-slate-500 mt-0.5">
                My Drive · Manage, preview, and share your cloud storage
              </p>
            </div>
          ) : section === 'my-drive' || (section === 'shared' && currentFolderId) ? (
            <Breadcrumbs items={breadcrumbs} onNavigate={onFolderChange} />
          ) : (
            <h1 className="font-display font-bold text-2xl text-slate-900">
              {sectionTitles[section]}
            </h1>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {section === 'trash' ? (
            (folders.length > 0 || files.length > 0) && (
              <button
                type="button"
                onClick={() => setConfirmEmptyTrash(true)}
                className="h-9 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Empty Trash</span>
              </button>
            )
          ) : (
            section !== 'shared' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setNewFolderName('');
                    setNewFolderOpen(true);
                  }}
                  className="h-9 px-3.5 rounded-xl border border-slate-200 hover:border-[#1D63DC] hover:bg-blue-50/50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer"
                >
                  <FolderPlus className="w-3.5 h-3.5 text-[#1D63DC]" />
                  <span>New Folder</span>
                </button>
                <button
                  type="button"
                  onClick={onTriggerUploadFiles}
                  className="h-9 px-3.5 rounded-xl bg-[#1D63DC] hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload Files</span>
                </button>
                <button
                  type="button"
                  onClick={onTriggerUploadFolder}
                  className="h-9 px-3.5 rounded-xl border border-slate-200 hover:border-[#1D63DC] hover:bg-blue-50/50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer"
                >
                  <FolderUp className="w-3.5 h-3.5 text-[#1D63DC]" />
                  <span className="hidden sm:inline">Upload Folder</span>
                </button>
              </>
            )
          )}

          {/* Grid / List Toggle */}
          <div className="flex items-center bg-slate-100 p-1 rounded-xl ml-1">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-white text-[#1D63DC] shadow-xs'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
              title="Grid view"
              aria-label="Grid view"
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-white text-[#1D63DC] shadow-xs'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
              title="List view"
              aria-label="List view"
            >
              <List className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Filters & Sorting Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-1 border-b border-slate-100">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:pb-0">
          {filterChips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={() => setCategoryFilter(chip.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                categoryFilter === chip.id
                  ? 'bg-blue-50 text-[#1D63DC] font-semibold'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <select
            value={modifiedFilter}
            onChange={(e) => setModifiedFilter(e.target.value)}
            className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs text-slate-700 bg-white outline-none"
            aria-label="Filter by modified date"
          >
            <option value="any">Any time</option>
            <option value="today">Modified today</option>
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs text-slate-700 bg-white outline-none"
            aria-label="Sort items by"
          >
            <option value="updated_at">Date modified</option>
            <option value="created_at">Date created</option>
            <option value="name">Name</option>
            <option value="size_bytes">File size</option>
            <option value="category">File type</option>
          </select>

          <button
            type="button"
            onClick={() => setSortOrder((o) => (o === 'asc' ? 'desc' : 'asc'))}
            className="h-8 px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs text-slate-700 flex items-center gap-1 cursor-pointer"
            title={`Sort ${sortOrder === 'asc' ? 'ascending' : 'descending'}`}
          >
            <ArrowUpDown className="w-3.5 h-3.5" />
            <span className="uppercase">{sortOrder}</span>
          </button>
        </div>
      </div>

      {/* Multi-Select Bulk Action Bar */}
      {totalSelected > 0 && (
        <div className="bg-blue-50 border border-blue-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="text-xs font-semibold text-[#1D63DC] tabular-nums">
              {totalSelected} selected
            </span>
            <button
              type="button"
              onClick={() => {
                setSelectedFileIds(new Set());
                setSelectedFolderIds(new Set());
              }}
              className="text-xs text-slate-600 hover:text-slate-900 flex items-center gap-1 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {section === 'trash' ? (
              <>
                <button
                  type="button"
                  onClick={() => handleBulkAction('restore')}
                  className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-800 hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Restore</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleBulkAction('delete')}
                  className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Permanently</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() =>
                    handleDownloadZip(
                      Array.from(selectedFileIds),
                      Array.from(selectedFolderIds)
                    )
                  }
                  className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-800 hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
                >
                  <Archive className="w-3.5 h-3.5 text-[#1D63DC]" />
                  <span>Download ZIP</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setMoveTarget({
                      mode: 'move',
                      fileIds: Array.from(selectedFileIds),
                      folderIds: Array.from(selectedFolderIds),
                    })
                  }
                  className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-800 hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
                >
                  <FolderInput className="w-3.5 h-3.5" />
                  <span>Move</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleBulkAction('star')}
                  className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-800 hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
                >
                  <Star className="w-3.5 h-3.5 text-amber-500" />
                  <span>Star</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleBulkAction('trash')}
                  className="px-3 py-1.5 rounded-lg bg-white border border-rose-200 text-xs font-medium text-rose-600 hover:bg-rose-50 flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Move to Trash</span>
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Quick Access & Suggested Files (shown on My Drive root when not filtering) */}
      {section === 'my-drive' &&
        !currentFolderId &&
        !isFiltering &&
        (quickFolders.length > 0 || suggestedFiles.length > 0) && (
          <section className="space-y-4">
            {quickFolders.length > 0 && (
              <div className="space-y-2.5">
                <h2 className="font-display font-semibold text-sm text-slate-800">Quick Access</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                  {quickFolders.map((folder, idx) => {
                    const isFeatured = idx === 0;
                    return (
                      <button
                        key={folder.id}
                        type="button"
                        onClick={() => onFolderChange(folder.id)}
                        className={`text-left p-4 rounded-2xl transition-colors cursor-pointer ${
                          isFeatured
                            ? 'bg-[#1D63DC] text-white hover:bg-blue-700'
                            : 'bg-[#F3F6FA] text-slate-900 hover:bg-slate-200/70'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-3">
                          <FolderTypeIcon
                            color={isFeatured ? '#FFFFFF' : folder.color}
                            className="w-5 h-5"
                          />
                          {folder.isStarred && (
                            <Star
                              className={`w-3.5 h-3.5 ${
                                isFeatured ? 'text-amber-300 fill-amber-300' : 'text-amber-500 fill-amber-500'
                              }`}
                            />
                          )}
                        </div>
                        <p className="text-sm font-semibold truncate">{folder.name}</p>
                        <p
                          className={`text-xs mt-1 tabular-nums ${
                            isFeatured ? 'text-blue-100' : 'text-slate-500'
                          }`}
                        >
                          Updated {formatDate(folder.updatedAt)}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {suggestedFiles.length > 0 && (
              <div className="space-y-2.5">
                <h2 className="font-display font-semibold text-sm text-slate-800">
                  Suggested & Recent Files
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                  {suggestedFiles.map((file) => (
                    <button
                      key={file.id}
                      type="button"
                      onClick={() => setPreviewFile(file)}
                      className="text-left p-3.5 rounded-2xl bg-white border border-slate-200 hover:border-[#1D63DC] transition-colors flex items-center gap-3 cursor-pointer"
                    >
                      <div className="w-10 h-10 rounded-xl bg-slate-100 flex items-center justify-center shrink-0">
                        <FileTypeIcon
                          category={file.category}
                          extension={file.extension}
                          className="w-5 h-5"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-slate-900 truncate">{file.name}</p>
                        <p className="text-xs text-slate-500 tabular-nums">
                          {formatBytes(file.sizeBytes)} · {formatDate(file.updatedAt)}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

      {/* Error Message */}
      {error && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-700">
          {error}
        </div>
      )}

      {/* Main Folder + File Explorer */}
      {loading ? (
        <div className="space-y-2">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-12 bg-slate-100 rounded-xl animate-pulse" />
          ))}
        </div>
      ) : folders.length === 0 && files.length === 0 ? (
        <div className="bg-slate-50/80 border border-dashed border-slate-300 rounded-2xl p-12 text-center">
          <UploadCloud className="w-10 h-10 text-[#1D63DC] mx-auto mb-3" />
          <h2 className="font-display font-semibold text-base text-slate-900">
            {section === 'trash'
              ? 'Trash is empty'
              : isFiltering
                ? 'No matching files or folders'
                : 'This folder is empty'}
          </h2>
          <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
            {section === 'trash'
              ? 'Deleted files and folders appear here so you can restore them or permanently free up storage.'
              : isFiltering
                ? 'Try clearing your search query or switching file category filters.'
                : 'Drag and drop files or entire folders here, or use Upload Files to start storing up to 100 GB.'}
          </p>
          {section === 'my-drive' && !isFiltering && (
            <div className="flex flex-wrap items-center justify-center gap-2.5 mt-5">
              <button
                type="button"
                onClick={onTriggerUploadFiles}
                className="px-4 py-2 rounded-xl bg-[#1D63DC] text-white text-xs font-semibold cursor-pointer"
              >
                Upload Files
              </button>
              <button
                type="button"
                onClick={() => {
                  setNewFolderName('');
                  setNewFolderOpen(true);
                }}
                className="px-4 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
              >
                Create Folder
              </button>
            </div>
          )}
        </div>
      ) : viewMode === 'grid' ? (
        <div className="space-y-6">
          {folders.length > 0 && (
            <div className="space-y-2.5">
              <h3 className="text-xs font-semibold text-slate-500">Folders</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                {folders.map((folder) => {
                  const selected = selectedFolderIds.has(folder.id);
                  const menuKey = `folder-${folder.id}`;
                  return (
                    <div
                      key={folder.id}
                      onDoubleClick={() => section !== 'trash' && onFolderChange(folder.id)}
                      className={`group relative rounded-2xl border p-4 transition-colors ${
                        selected
                          ? 'bg-blue-50/70 border-[#1D63DC]'
                          : 'bg-white border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <button
                            type="button"
                            onClick={() => toggleSelectFolder(folder.id)}
                            className="text-slate-400 hover:text-[#1D63DC] cursor-pointer"
                            aria-label={`Select ${folder.name}`}
                          >
                            {selected ? (
                              <CheckSquare className="w-4 h-4 text-[#1D63DC]" />
                            ) : (
                              <Square className="w-4 h-4" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => section !== 'trash' && onFolderChange(folder.id)}
                            className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
                          >
                            <FolderTypeIcon color={folder.color} className="w-5 h-5 shrink-0" />
                            <span className="text-sm font-medium text-slate-900 truncate">
                              {folder.name}
                            </span>
                          </button>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {folder.isStarred && (
                            <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenMenuKey(openMenuKey === menuKey ? null : menuKey);
                            }}
                            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                            aria-label="Folder actions"
                          >
                            <MoreVertical className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {openMenuKey === menuKey && (
                        <ItemActionMenu
                          type="folder"
                          isTrashed={folder.isTrashed}
                          isStarred={folder.isStarred}
                          onOpen={() => onFolderChange(folder.id)}
                          onDownloadZip={() =>
                            handleDownloadZip([], [folder.id], `${folder.name}.zip`)
                          }
                          onShare={() =>
                            setShareTarget({
                              itemType: 'folder',
                              itemId: folder.id,
                              itemName: folder.name,
                            })
                          }
                          onRename={() => {
                            setRenameTarget({ type: 'folder', id: folder.id, name: folder.name });
                            setRenameValue(folder.name);
                          }}
                          onMove={() =>
                            setMoveTarget({ mode: 'move', fileIds: [], folderIds: [folder.id] })
                          }
                          onStar={() => toggleStar('folder', folder.id)}
                          onTrash={() => trashItem('folder', folder.id)}
                          onRestore={() => restoreItem('folder', folder.id)}
                          onDeleteForever={() => deleteForever('folder', folder.id)}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {files.length > 0 && (
            <div className="space-y-2.5">
              <h3 className="text-xs font-semibold text-slate-500">Files</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                {files.map((file) => {
                  const selected = selectedFileIds.has(file.id);
                  const menuKey = `file-${file.id}`;
                  return (
                    <div
                      key={file.id}
                      onDoubleClick={() => setPreviewFile(file)}
                      className={`group relative rounded-2xl border p-4 transition-colors ${
                        selected
                          ? 'bg-blue-50/70 border-[#1D63DC]'
                          : 'bg-white border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2 mb-3">
                        <button
                          type="button"
                          onClick={() => toggleSelectFile(file.id)}
                          className="text-slate-400 hover:text-[#1D63DC] cursor-pointer mt-0.5"
                          aria-label={`Select ${file.name}`}
                        >
                          {selected ? (
                            <CheckSquare className="w-4 h-4 text-[#1D63DC]" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => setPreviewFile(file)}
                          className="cursor-pointer"
                        >
                          <FileThumbnail file={file} className="w-16 h-16" />
                        </button>

                        <div className="flex items-center gap-0.5">
                          {file.isStarred && (
                            <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenMenuKey(openMenuKey === menuKey ? null : menuKey);
                            }}
                            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                            aria-label="File actions"
                          >
                            <MoreVertical className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => setPreviewFile(file)}
                        className="w-full text-left cursor-pointer"
                      >
                        <p className="text-sm font-medium text-slate-900 truncate">{file.name}</p>
                        <p className="text-xs text-slate-500 mt-1 tabular-nums truncate">
                          {formatBytes(file.sizeBytes)} · {formatDate(file.updatedAt)}
                        </p>
                      </button>

                      {openMenuKey === menuKey && (
                        <ItemActionMenu
                          type="file"
                          isTrashed={file.isTrashed}
                          isStarred={file.isStarred}
                          onPreview={() => setPreviewFile(file)}
                          onDownload={() => handleDownloadFile(file)}
                          onDownloadZip={() =>
                            handleDownloadZip([file.id], [], `${file.name}.zip`)
                          }
                          onShare={() =>
                            setShareTarget({
                              itemType: 'file',
                              itemId: file.id,
                              itemName: file.name,
                            })
                          }
                          onRename={() => {
                            setRenameTarget({ type: 'file', id: file.id, name: file.name });
                            setRenameValue(file.name);
                          }}
                          onMove={() =>
                            setMoveTarget({ mode: 'move', fileIds: [file.id], folderIds: [] })
                          }
                          onCopy={() =>
                            setMoveTarget({ mode: 'copy', fileIds: [file.id], folderIds: [] })
                          }
                          onStar={() => toggleStar('file', file.id)}
                          onTrash={() => trashItem('file', file.id)}
                          onRestore={() => restoreItem('file', file.id)}
                          onDeleteForever={() => deleteForever('file', file.id)}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* High-Density List View (matching reference layout) */
        <div className="bg-white rounded-2xl border border-slate-200 overflow-visible">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
            <h2 className="font-display font-semibold text-sm text-slate-800">All Files</h2>
            <span className="text-xs text-slate-500 tabular-nums">
              {folders.length} folders · {files.length} files
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-xs font-semibold text-slate-500">
                  <th className="py-2.5 pl-4 pr-2 w-10"></th>
                  <th className="py-2.5 px-2">Name</th>
                  <th className="py-2.5 px-3 hidden sm:table-cell">Owner</th>
                  <th className="py-2.5 px-3 hidden md:table-cell">Last Modified</th>
                  <th className="py-2.5 px-3 text-right">File Size</th>
                  <th className="py-2.5 pr-4 pl-2 w-16 text-right"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {folders.map((folder) => {
                  const selected = selectedFolderIds.has(folder.id);
                  const menuKey = `list-folder-${folder.id}`;
                  return (
                    <tr key={folder.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-2.5 pl-4 pr-2">
                        <button
                          type="button"
                          onClick={() => toggleSelectFolder(folder.id)}
                          className="text-slate-400 hover:text-[#1D63DC] cursor-pointer"
                        >
                          {selected ? (
                            <CheckSquare className="w-4 h-4 text-[#1D63DC]" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                      </td>
                      <td className="py-2.5 px-2">
                        <button
                          type="button"
                          onClick={() => section !== 'trash' && onFolderChange(folder.id)}
                          className="flex items-center gap-2.5 font-medium text-slate-900 hover:text-[#1D63DC] cursor-pointer text-left"
                        >
                          <FolderTypeIcon color={folder.color} className="w-4 h-4 shrink-0" />
                          <span className="truncate max-w-[220px] sm:max-w-xs">{folder.name}</span>
                        </button>
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-500 hidden sm:table-cell">
                        {folder.ownerId === user?.id ? 'me' : folder.ownerName || 'Shared'}
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-500 tabular-nums hidden md:table-cell">
                        {formatDate(folder.updatedAt)}
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-400 text-right tabular-nums">
                        —
                      </td>
                      <td className="py-2.5 pr-4 pl-2 text-right relative">
                        <div className="inline-flex items-center gap-1">
                          {folder.isStarred && (
                            <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenMenuKey(openMenuKey === menuKey ? null : menuKey);
                            }}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            <MoreVertical className="w-4 h-4" />
                          </button>
                        </div>

                        {openMenuKey === menuKey && (
                          <ItemActionMenu
                            type="folder"
                            isTrashed={folder.isTrashed}
                            isStarred={folder.isStarred}
                            onOpen={() => onFolderChange(folder.id)}
                            onDownloadZip={() =>
                              handleDownloadZip([], [folder.id], `${folder.name}.zip`)
                            }
                            onShare={() =>
                              setShareTarget({
                                itemType: 'folder',
                                itemId: folder.id,
                                itemName: folder.name,
                              })
                            }
                            onRename={() => {
                              setRenameTarget({
                                type: 'folder',
                                id: folder.id,
                                name: folder.name,
                              });
                              setRenameValue(folder.name);
                            }}
                            onMove={() =>
                              setMoveTarget({ mode: 'move', fileIds: [], folderIds: [folder.id] })
                            }
                            onStar={() => toggleStar('folder', folder.id)}
                            onTrash={() => trashItem('folder', folder.id)}
                            onRestore={() => restoreItem('folder', folder.id)}
                            onDeleteForever={() => deleteForever('folder', folder.id)}
                          />
                        )}
                      </td>
                    </tr>
                  );
                })}

                {files.map((file) => {
                  const selected = selectedFileIds.has(file.id);
                  const menuKey = `list-file-${file.id}`;
                  return (
                    <tr key={file.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-2.5 pl-4 pr-2">
                        <button
                          type="button"
                          onClick={() => toggleSelectFile(file.id)}
                          className="text-slate-400 hover:text-[#1D63DC] cursor-pointer"
                        >
                          {selected ? (
                            <CheckSquare className="w-4 h-4 text-[#1D63DC]" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                      </td>
                      <td className="py-2.5 px-2">
                        <button
                          type="button"
                          onClick={() => setPreviewFile(file)}
                          className="flex items-center gap-2.5 font-medium text-slate-900 hover:text-[#1D63DC] cursor-pointer text-left"
                        >
                          <FileTypeIcon
                            category={file.category}
                            extension={file.extension}
                            className="w-4 h-4 shrink-0"
                          />
                          <span className="truncate max-w-[220px] sm:max-w-xs">{file.name}</span>
                        </button>
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-500 hidden sm:table-cell">
                        {file.ownerId === user?.id ? 'me' : file.ownerName || 'Shared'}
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-500 tabular-nums hidden md:table-cell">
                        {formatDate(file.updatedAt)}
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-600 text-right tabular-nums">
                        {formatBytes(file.sizeBytes)}
                      </td>
                      <td className="py-2.5 pr-4 pl-2 text-right relative">
                        <div className="inline-flex items-center gap-1">
                          {file.isStarred && (
                            <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenMenuKey(openMenuKey === menuKey ? null : menuKey);
                            }}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            <MoreVertical className="w-4 h-4" />
                          </button>
                        </div>

                        {openMenuKey === menuKey && (
                          <ItemActionMenu
                            type="file"
                            isTrashed={file.isTrashed}
                            isStarred={file.isStarred}
                            onPreview={() => setPreviewFile(file)}
                            onDownload={() => handleDownloadFile(file)}
                            onDownloadZip={() =>
                              handleDownloadZip([file.id], [], `${file.name}.zip`)
                            }
                            onShare={() =>
                              setShareTarget({
                                itemType: 'file',
                                itemId: file.id,
                                itemName: file.name,
                              })
                            }
                            onRename={() => {
                              setRenameTarget({ type: 'file', id: file.id, name: file.name });
                              setRenameValue(file.name);
                            }}
                            onMove={() =>
                              setMoveTarget({ mode: 'move', fileIds: [file.id], folderIds: [] })
                            }
                            onCopy={() =>
                              setMoveTarget({ mode: 'copy', fileIds: [file.id], folderIds: [] })
                            }
                            onStar={() => toggleStar('file', file.id)}
                            onTrash={() => trashItem('file', file.id)}
                            onRestore={() => restoreItem('file', file.id)}
                            onDeleteForever={() => deleteForever('file', file.id)}
                          />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {hasMore && !loading && (
        <div className="flex justify-center pt-2">
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => fetchItems(page + 1, true)}
            className="px-5 py-2.5 rounded-xl border border-slate-200 hover:border-[#1D63DC] text-xs font-semibold text-slate-700 hover:text-[#1D63DC] bg-white transition-colors disabled:opacity-60 cursor-pointer"
          >
            {loadingMore ? 'Loading more files...' : 'Load More Files'}
          </button>
        </div>
      )}

      {/* New Folder Modal */}
      {newFolderOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateFolder}
            className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-sm p-6 space-y-4"
          >
            <h2 className="font-display font-semibold text-base text-slate-900">
              Create New Folder
            </h2>
            <input
              type="text"
              autoFocus
              required
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Folder name (e.g. Computer Science)"
              className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm outline-none focus:border-[#1D63DC]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewFolderOpen(false)}
                className="px-4 py-2 rounded-xl text-sm font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#1D63DC] text-white text-sm font-semibold cursor-pointer"
              >
                Create
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Rename Modal */}
      {renameTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleRenameSubmit}
            className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-sm p-6 space-y-4"
          >
            <h2 className="font-display font-semibold text-base text-slate-900">
              Rename {renameTarget.type === 'folder' ? 'Folder' : 'File'}
            </h2>
            <input
              type="text"
              autoFocus
              required
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm outline-none focus:border-[#1D63DC]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="px-4 py-2 rounded-xl text-sm font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#1D63DC] text-white text-sm font-semibold cursor-pointer"
              >
                Save Name
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Empty Trash Confirmation */}
      {confirmEmptyTrash && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-sm p-6 space-y-4">
            <h2 className="font-display font-semibold text-base text-slate-900">Empty Trash?</h2>
            <p className="text-sm text-slate-500">
              All trashed files and folders will be permanently deleted and cannot be recovered.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmEmptyTrash(false)}
                className="px-4 py-2 rounded-xl text-sm font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleEmptyTrash}
                className="px-4 py-2 rounded-xl bg-rose-600 text-white text-sm font-semibold cursor-pointer"
              >
                Delete Forever
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Preview Modal */}
      {previewFile && (
        <PreviewModal
          file={previewFile}
          onClose={() => setPreviewFile(null)}
          onShare={(f) => {
            setPreviewFile(null);
            setShareTarget({ itemType: 'file', itemId: f.id, itemName: f.name });
          }}
        />
      )}

      {/* Share Modal */}
      {shareTarget && (
        <ShareModal
          itemType={shareTarget.itemType}
          itemId={shareTarget.itemId}
          itemName={shareTarget.itemName}
          onClose={() => setShareTarget(null)}
        />
      )}

      {/* Move / Copy Folder Picker */}
      {moveTarget && (
        <FolderPickerModal
          title={moveTarget.mode === 'copy' ? 'Copy File To...' : 'Move Items To...'}
          confirmLabel={moveTarget.mode === 'copy' ? 'Copy Here' : 'Move Here'}
          excludedFolderIds={moveTarget.folderIds}
          onConfirm={async (targetFolderId) => {
            if (!token) return;
            if (moveTarget.mode === 'copy' && moveTarget.fileIds[0]) {
              await apiFetch(
                `/api/files/${moveTarget.fileIds[0]}/copy`,
                { method: 'POST', body: JSON.stringify({ folderId: targetFolderId }) },
                token
              );
            } else {
              await apiFetch(
                '/api/drive/bulk',
                {
                  method: 'POST',
                  body: JSON.stringify({
                    action: 'move',
                    fileIds: moveTarget.fileIds,
                    folderIds: moveTarget.folderIds,
                    targetFolderId,
                  }),
                },
                token
              );
            }
            await fetchItems();
          }}
          onClose={() => setMoveTarget(null)}
        />
      )}
    </div>
  );
}

function ItemActionMenu({
  type,
  isTrashed,
  isStarred,
  onOpen,
  onPreview,
  onDownload,
  onDownloadZip,
  onShare,
  onRename,
  onMove,
  onCopy,
  onStar,
  onTrash,
  onRestore,
  onDeleteForever,
}: {
  type: 'file' | 'folder';
  isTrashed: boolean;
  isStarred: boolean;
  onOpen?: () => void;
  onPreview?: () => void;
  onDownload?: () => void;
  onDownloadZip: () => void;
  onShare: () => void;
  onRename: () => void;
  onMove: () => void;
  onCopy?: () => void;
  onStar: () => void;
  onTrash: () => void;
  onRestore: () => void;
  onDeleteForever: () => void;
}) {
  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="absolute right-2 top-10 z-30 w-48 bg-white rounded-xl border border-slate-200 shadow-lg py-1.5 text-left"
    >
      {isTrashed ? (
        <>
          <button
            type="button"
            onClick={onRestore}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5 text-[#1D63DC]" />
            <span>Restore</span>
          </button>
          <button
            type="button"
            onClick={onDeleteForever}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-rose-600 hover:bg-rose-50 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete Permanently</span>
          </button>
        </>
      ) : (
        <>
          {type === 'folder' && onOpen && (
            <button
              type="button"
              onClick={onOpen}
              className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Open Folder</span>
            </button>
          )}
          {type === 'file' && onPreview && (
            <button
              type="button"
              onClick={onPreview}
              className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Preview</span>
            </button>
          )}
          {type === 'file' && onDownload && (
            <button
              type="button"
              onClick={onDownload}
              className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download</span>
            </button>
          )}
          <button
            type="button"
            onClick={onDownloadZip}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Archive className="w-3.5 h-3.5" />
            <span>Download as ZIP</span>
          </button>
          <button
            type="button"
            onClick={onShare}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>Share</span>
          </button>
          <div className="my-1 border-t border-slate-100" />
          <button
            type="button"
            onClick={onRename}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Pencil className="w-3.5 h-3.5" />
            <span>Rename</span>
          </button>
          <button
            type="button"
            onClick={onMove}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <FolderInput className="w-3.5 h-3.5" />
            <span>Move to</span>
          </button>
          {type === 'file' && onCopy && (
            <button
              type="button"
              onClick={onCopy}
              className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Make a Copy</span>
            </button>
          )}
          <button
            type="button"
            onClick={onStar}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Star className="w-3.5 h-3.5 text-amber-500" />
            <span>{isStarred ? 'Remove Star' : 'Add to Starred'}</span>
          </button>
          <div className="my-1 border-t border-slate-100" />
          <button
            type="button"
            onClick={onTrash}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-rose-600 hover:bg-rose-50 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Move to Trash</span>
          </button>
        </>
      )}
    </div>
  );
}
