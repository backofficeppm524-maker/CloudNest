import React, { useEffect, useState, useCallback } from 'react';
import { Cloud, Lock, Download, Eye, Folder, AlertCircle } from 'lucide-react';
import { apiFetch, apiUrl } from '../services/api';
import type { DriveFile, DriveFolder } from '../types/drive';
import { formatBytes, formatDate } from '../utils/format';
import { FileTypeIcon } from '../components/FileIcon';
import { PreviewModal } from '../components/PreviewModal';

interface PublicShareMeta {
  itemType: 'file' | 'folder';
  permission: 'viewer' | 'editor';
  requiresPassword: boolean;
  expiresAt: string | null;
  ownerName: string;
}

interface VerifiedFile extends DriveFile {
  signedUrl: string;
  downloadUrl: string;
}

export function SharedPublicPage({ shareToken }: { shareToken: string }) {
  const [meta, setMeta] = useState<PublicShareMeta | null>(null);
  const [password, setPassword] = useState('');
  const [verifiedData, setVerifiedData] = useState<{
    itemType: 'file' | 'folder';
    file?: DriveFile;
    signedUrl?: string;
    downloadUrl?: string;
    folder?: DriveFolder;
    files?: VerifiedFile[];
  } | null>(null);
  const [previewTarget, setPreviewTarget] = useState<{
    file: DriveFile;
    signedUrl: string;
    downloadUrl: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const verify = useCallback(
    async (pwd?: string) => {
      setError(null);
      try {
        const res = await apiFetch<{
          itemType: 'file' | 'folder';
          file?: DriveFile;
          signedUrl?: string;
          downloadUrl?: string;
          folder?: DriveFolder;
          files?: VerifiedFile[];
        }>(`/api/shares/public/${encodeURIComponent(shareToken)}/verify`, {
          method: 'POST',
          body: JSON.stringify({ password: pwd }),
        });
        setVerifiedData(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to open shared link');
      }
    },
    [shareToken]
  );

  useEffect(() => {
    apiFetch<PublicShareMeta>(`/api/shares/public/${encodeURIComponent(shareToken)}`)
      .then(async (m) => {
        setMeta(m);
        if (!m.requiresPassword) {
          await verify();
        }
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Share link not found');
      })
      .finally(() => setLoading(false));
  }, [shareToken, verify]);

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await verify(password);
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between">
        <a href="/" className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#1D63DC] flex items-center justify-center text-white">
            <Cloud className="w-4 h-4" />
          </div>
          <span className="font-display font-bold text-lg text-slate-900">MY CLOUD DRIVE</span>
        </a>
        <a
          href="/"
          className="text-xs font-semibold text-[#1D63DC] hover:underline"
        >
          Open My Drive
        </a>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        {loading ? (
          <p className="text-sm text-slate-500">Checking shared link...</p>
        ) : error && !meta?.requiresPassword ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 max-w-md w-full text-center space-y-3">
            <AlertCircle className="w-10 h-10 text-rose-500 mx-auto" />
            <h1 className="font-display font-semibold text-lg text-slate-900">Link Unavailable</h1>
            <p className="text-sm text-slate-500">{error}</p>
          </div>
        ) : meta?.requiresPassword && !verifiedData ? (
          <form
            onSubmit={handlePasswordSubmit}
            className="bg-white rounded-2xl border border-slate-200 p-8 max-w-md w-full space-y-4"
          >
            <div className="w-11 h-11 rounded-xl bg-blue-50 text-[#1D63DC] flex items-center justify-center">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-display font-bold text-lg text-slate-900">
                Password Protected Share
              </h1>
              <p className="text-xs text-slate-500 mt-1">
                Shared by {meta.ownerName}. Enter the link password to continue.
              </p>
            </div>

            {error && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {error}
              </div>
            )}

            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter share password"
              className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm focus:border-[#1D63DC] outline-none"
            />
            <button
              type="submit"
              className="w-full h-10 rounded-xl bg-[#1D63DC] hover:bg-blue-700 text-white text-sm font-semibold cursor-pointer"
            >
              Unlock Shared Item
            </button>
          </form>
        ) : verifiedData?.itemType === 'file' && verifiedData.file ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 max-w-lg w-full space-y-6">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-xl bg-slate-100 flex items-center justify-center shrink-0">
                <FileTypeIcon
                  category={verifiedData.file.category}
                  extension={verifiedData.file.extension}
                  className="w-6 h-6"
                />
              </div>
              <div className="min-w-0">
                <h1 className="font-display font-bold text-lg text-slate-900 truncate">
                  {verifiedData.file.name}
                </h1>
                <p className="text-xs text-slate-500 tabular-nums">
                  {formatBytes(verifiedData.file.sizeBytes)} · Shared by {meta?.ownerName}
                </p>
              </div>
            </div>

            <div className="flex gap-3">
              {verifiedData.signedUrl && (
                <button
                  type="button"
                  onClick={() =>
                    setPreviewTarget({
                      file: verifiedData.file!,
                      signedUrl: apiUrl(verifiedData.signedUrl!),
                      downloadUrl: apiUrl(verifiedData.downloadUrl!),
                    })
                  }
                  className="flex-1 h-10 rounded-xl border border-slate-300 hover:bg-slate-50 text-sm font-semibold text-slate-800 flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Eye className="w-4 h-4" />
                  <span>Preview</span>
                </button>
              )}
              {verifiedData.downloadUrl && (
                <a
                  href={apiUrl(verifiedData.downloadUrl)}
                  download={verifiedData.file.name}
                  className="flex-1 h-10 rounded-xl bg-[#1D63DC] hover:bg-blue-700 text-white text-sm font-semibold flex items-center justify-center gap-2"
                >
                  <Download className="w-4 h-4" />
                  <span>Download</span>
                </a>
              )}
            </div>
          </div>
        ) : verifiedData?.itemType === 'folder' && verifiedData.folder ? (
          <div className="bg-white rounded-2xl border border-slate-200 max-w-3xl w-full overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center gap-3">
              <Folder className="w-5 h-5 text-[#1D63DC]" />
              <div>
                <h1 className="font-display font-bold text-base text-slate-900">
                  {verifiedData.folder.name}
                </h1>
                <p className="text-xs text-slate-500">Shared folder by {meta?.ownerName}</p>
              </div>
            </div>
            <div className="divide-y divide-slate-100">
              {(verifiedData.files || []).length === 0 ? (
                <p className="px-6 py-8 text-center text-sm text-slate-500">
                  This shared folder is empty.
                </p>
              ) : (
                (verifiedData.files || []).map((f) => (
                  <div
                    key={f.id}
                    className="px-6 py-3 flex items-center justify-between gap-4 hover:bg-slate-50"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <FileTypeIcon category={f.category} extension={f.extension} />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 truncate">{f.name}</p>
                        <p className="text-xs text-slate-500 tabular-nums">
                          {formatBytes(f.sizeBytes)} · {formatDate(f.updatedAt)}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewTarget({
                            file: f,
                            signedUrl: apiUrl(f.signedUrl),
                            downloadUrl: apiUrl(f.downloadUrl),
                          })
                        }
                        className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                      >
                        Preview
                      </button>
                      <a
                        href={apiUrl(f.downloadUrl)}
                        download={f.name}
                        className="px-3 py-1.5 rounded-lg bg-[#1D63DC] text-white text-xs font-medium"
                      >
                        Download
                      </a>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : null}
      </main>

      {previewTarget && (
        <PreviewModal
          file={previewTarget.file}
          publicSignedUrl={previewTarget.signedUrl}
          publicDownloadUrl={previewTarget.downloadUrl}
          onClose={() => setPreviewTarget(null)}
          onShare={() => {}}
        />
      )}
    </div>
  );
}
