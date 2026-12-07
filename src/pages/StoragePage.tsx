import { useEffect, useState } from 'react';
import { Database, FileText, Image, Film, Music, FileArchive, File, AlertCircle } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { apiFetch } from '../services/api';
import type { StorageUsage } from '../types/drive';
import { formatBytes } from '../utils/format';

export function StoragePage() {
  const { token, storage, setStorage } = useAuth();
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!token) return;
    apiFetch<{ storage: StorageUsage }>('/api/storage', {}, token)
      .then((res) => setStorage(res.storage))
      .finally(() => setLoading(false));
  }, [token, setStorage]);

  const s = storage;
  const used = s?.usedBytes ?? 0;
  const quota = s?.quotaBytes ?? 107374182400;
  const available = Math.max(0, quota - used);
  const pct = quota > 0 ? Math.min(100, (used / quota) * 100) : 0;

  const breakdown = [
    {
      label: 'Documents',
      bytes: s?.documentsBytes ?? 0,
      color: 'bg-[#1D63DC]',
      icon: FileText,
    },
    {
      label: 'Images',
      bytes: s?.imagesBytes ?? 0,
      color: 'bg-sky-500',
      icon: Image,
    },
    {
      label: 'Videos',
      bytes: s?.videosBytes ?? 0,
      color: 'bg-violet-500',
      icon: Film,
    },
    {
      label: 'Audio',
      bytes: s?.audioBytes ?? 0,
      color: 'bg-teal-500',
      icon: Music,
    },
    {
      label: 'PDFs',
      bytes: s?.pdfsBytes ?? 0,
      color: 'bg-rose-500',
      icon: FileText,
    },
    {
      label: 'Archives',
      bytes: s?.archivesBytes ?? 0,
      color: 'bg-amber-500',
      icon: FileArchive,
    },
    {
      label: 'Other Files',
      bytes: s?.otherBytes ?? 0,
      color: 'bg-slate-400',
      icon: File,
    },
  ];

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="font-display font-bold text-2xl text-slate-900">Storage Management</h1>
        <p className="text-sm text-slate-500 mt-1">
          Real-time server-verified storage consumption across your personal drive
        </p>
      </div>

      {/* Main Quota Summary Card */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-blue-50 text-[#1D63DC] flex items-center justify-center">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-medium text-slate-500">Total Storage Capacity</p>
              <p className="text-xl font-display font-bold text-slate-900 tabular-nums">
                {formatBytes(quota, 0)}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-6 text-sm">
            <div>
              <p className="text-xs text-slate-500">Used</p>
              <p className="font-semibold text-slate-900 tabular-nums">{formatBytes(used)}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Available</p>
              <p className="font-semibold text-emerald-700 tabular-nums">{formatBytes(available)}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Percentage</p>
              <p className="font-semibold text-[#1D63DC] tabular-nums">{pct.toFixed(2)}%</p>
            </div>
          </div>
        </div>

        {/* Stacked Segmented Bar */}
        <div className="w-full h-3 bg-slate-100 rounded-full overflow-hidden flex">
          {used > 0 &&
            breakdown.map((item) => {
              const itemPct = quota > 0 ? (item.bytes / quota) * 100 : 0;
              if (item.bytes === 0) return null;
              return (
                <div
                  key={item.label}
                  className={`${item.color} h-full`}
                  style={{ width: `${Math.max(0.5, itemPct)}%` }}
                  title={`${item.label}: ${formatBytes(item.bytes)}`}
                />
              );
            })}
        </div>

        <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600">
          <AlertCircle className="w-4 h-4 text-[#1D63DC] shrink-0 mt-0.5" />
          <p>
            100 GB is the configured application quota. When deploying to production, verify your cloud provider storage plan and bandwidth allowance match your user quotas.
          </p>
        </div>
      </div>

      {/* Breakdown Table */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <h2 className="font-display font-semibold text-base text-slate-900">
            Consumption by File Type
          </h2>
          <span className="text-xs text-slate-500 tabular-nums">
            {loading ? 'Refreshing...' : `${s?.fileCount ?? 0} total files`}
          </span>
        </div>

        <div className="divide-y divide-slate-100">
          {breakdown.map((item) => {
            const Icon = item.icon;
            const shareOfUsed = used > 0 ? (item.bytes / used) * 100 : 0;
            return (
              <div
                key={item.label}
                className="px-6 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50/70"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className={`w-2.5 h-2.5 rounded-full ${item.color} shrink-0`} />
                  <Icon className="w-4 h-4 text-slate-500 shrink-0" />
                  <span className="text-sm font-medium text-slate-800">{item.label}</span>
                </div>

                <div className="flex items-center gap-6 shrink-0">
                  <span className="text-xs text-slate-400 tabular-nums w-12 text-right">
                    {shareOfUsed.toFixed(0)}%
                  </span>
                  <span className="text-sm font-semibold text-slate-900 tabular-nums w-24 text-right">
                    {formatBytes(item.bytes)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
