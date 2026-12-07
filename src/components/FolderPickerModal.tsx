import { useEffect, useState } from 'react';
import { X, Folder, HardDrive } from 'lucide-react';
import { apiFetch } from '../services/api';
import { useAuth } from '../contexts/AuthContext';

interface FolderOption {
  id: string;
  parentId: string | null;
  name: string;
  color: string;
}

interface FolderPickerModalProps {
  title: string;
  confirmLabel: string;
  excludedFolderIds?: string[];
  onConfirm: (targetFolderId: string | null) => Promise<void>;
  onClose: () => void;
}

export function FolderPickerModal({
  title,
  confirmLabel,
  excludedFolderIds = [],
  onConfirm,
  onClose,
}: FolderPickerModalProps) {
  const { token } = useAuth();
  const [folders, setFolders] = useState<FolderOption[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!token) return;
    apiFetch<{ folders: FolderOption[] }>('/api/folders/tree', {}, token)
      .then((res) => setFolders(res.folders.filter((f) => !excludedFolderIds.includes(f.id))))
      .finally(() => setLoading(false));
  }, [token, excludedFolderIds]);

  const handleConfirm = async () => {
    setSubmitting(true);
    try {
      await onConfirm(selectedId);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <h3 className="font-display font-semibold text-base text-slate-900">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 max-h-80 overflow-y-auto space-y-1">
          <button
            type="button"
            onClick={() => setSelectedId(null)}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
              selectedId === null
                ? 'bg-blue-50 text-[#1D63DC] border border-blue-200'
                : 'text-slate-700 hover:bg-slate-50 border border-transparent'
            }`}
          >
            <HardDrive className="w-4 h-4 shrink-0" />
            <span>My Drive (Root)</span>
          </button>

          {loading ? (
            <p className="text-xs text-slate-400 px-3 py-4">Loading folders...</p>
          ) : (
            folders.map((folder) => (
              <button
                key={folder.id}
                type="button"
                onClick={() => setSelectedId(folder.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm transition-colors cursor-pointer ${
                  selectedId === folder.id
                    ? 'bg-blue-50 text-[#1D63DC] font-medium border border-blue-200'
                    : 'text-slate-700 hover:bg-slate-50 border border-transparent'
                }`}
              >
                <Folder className="w-4 h-4 shrink-0 text-[#1D63DC]" />
                <span className="truncate">{folder.name}</span>
              </button>
            ))
          )}
        </div>

        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-100 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-sm font-medium text-slate-600 hover:bg-slate-200/70 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={submitting}
            className="px-4 py-2 rounded-xl text-sm font-semibold bg-[#1D63DC] hover:bg-blue-700 text-white disabled:opacity-60 cursor-pointer"
          >
            {submitting ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
