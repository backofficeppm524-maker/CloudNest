import { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Pause,
  Play,
  RotateCcw,
  X,
  CheckCircle2,
  AlertCircle,
  UploadCloud,
} from 'lucide-react';
import { useUpload } from '../contexts/UploadContext';
import { formatBytes, formatSpeed, formatEta } from '../utils/format';

export function UploadPanel() {
  const {
    tasks,
    isPanelOpen,
    setIsPanelOpen,
    pauseUpload,
    resumeUpload,
    retryUpload,
    cancelUpload,
    clearCompleted,
  } = useUpload();

  const [filterTab, setFilterTab] = useState<'all' | 'active' | 'completed' | 'failed'>('all');

  if (tasks.length === 0) return null;

  const activeCount = tasks.filter(
    (t) => t.status === 'uploading' || t.status === 'queued' || t.status === 'paused'
  ).length;
  const completedCount = tasks.filter((t) => t.status === 'completed').length;
  const failedCount = tasks.filter((t) => t.status === 'failed').length;

  const filteredTasks = tasks.filter((t) => {
    if (filterTab === 'active') {
      return t.status === 'uploading' || t.status === 'queued' || t.status === 'paused';
    }
    if (filterTab === 'completed') return t.status === 'completed';
    if (filterTab === 'failed') return t.status === 'failed';
    return true;
  });

  return (
    <div className="fixed bottom-4 right-4 z-40 w-[92vw] max-w-md bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden">
      {/* Header */}
      <div className="bg-slate-900 text-white px-4 py-3 flex items-center justify-between">
        <div className="flex items-center gap-2.5 min-w-0">
          <UploadCloud className="w-4 h-4 text-sky-400 shrink-0" />
          <span className="text-sm font-semibold truncate">
            {activeCount > 0
              ? `Uploading ${activeCount} item${activeCount > 1 ? 's' : ''}`
              : `${completedCount} upload${completedCount === 1 ? '' : 's'} complete`}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {completedCount > 0 && (
            <button
              type="button"
              onClick={clearCompleted}
              className="text-xs text-slate-300 hover:text-white px-2 py-1 rounded cursor-pointer"
            >
              Clear done
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsPanelOpen(!isPanelOpen)}
            className="p-1 rounded hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
            aria-label={isPanelOpen ? 'Collapse upload queue' : 'Expand upload queue'}
          >
            {isPanelOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {isPanelOpen && (
        <>
          {/* Filter Tabs */}
          <div className="flex items-center gap-1 px-3 py-2 bg-slate-50 border-b border-slate-200 text-xs">
            {(
              [
                { id: 'all', label: `All (${tasks.length})` },
                { id: 'active', label: `Queue (${activeCount})` },
                { id: 'completed', label: `Done (${completedCount})` },
                { id: 'failed', label: `Failed (${failedCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterTab(tab.id)}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                  filterTab === tab.id
                    ? 'bg-white text-[#1D63DC] shadow-xs border border-slate-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Task List */}
          <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
            {filteredTasks.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-slate-500">
                No uploads in this view.
              </div>
            ) : (
              filteredTasks.map((task) => (
                <div key={task.id} className="px-4 py-3 space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-slate-900 truncate">
                        {task.fileName}
                      </p>
                      <p className="text-[11px] text-slate-500 truncate tabular-nums">
                        {formatBytes(task.bytesUploaded)} / {formatBytes(task.fileSize)}
                        {task.status === 'uploading' && (
                          <>
                            {' · '}
                            {task.progress.toFixed(0)}%
                            {' · '}
                            {formatSpeed(task.speedBps)}
                            {' · '}
                            {formatEta(task.etaSeconds)}
                          </>
                        )}
                        {task.status === 'paused' && ' · Paused'}
                        {task.status === 'queued' && ' · Queued'}
                      </p>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {task.status === 'uploading' && (
                        <button
                          type="button"
                          onClick={() => pauseUpload(task.id)}
                          className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
                          title="Pause upload"
                          aria-label="Pause upload"
                        >
                          <Pause className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {task.status === 'paused' && (
                        <button
                          type="button"
                          onClick={() => resumeUpload(task.id)}
                          className="p-1.5 rounded-md text-[#1D63DC] hover:bg-blue-50 cursor-pointer"
                          title="Resume upload"
                          aria-label="Resume upload"
                        >
                          <Play className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {task.status === 'failed' && (
                        <button
                          type="button"
                          onClick={() => retryUpload(task.id)}
                          className="p-1.5 rounded-md text-amber-600 hover:bg-amber-50 cursor-pointer"
                          title="Retry upload"
                          aria-label="Retry upload"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {task.status === 'completed' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 m-1" />
                      ) : (
                        <button
                          type="button"
                          onClick={() => cancelUpload(task.id)}
                          className="p-1.5 rounded-md text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                          title="Cancel upload"
                          aria-label="Cancel upload"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {task.status !== 'completed' && (
                    <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all duration-150 rounded-full ${
                          task.status === 'failed'
                            ? 'bg-rose-500'
                            : task.status === 'paused'
                              ? 'bg-amber-400'
                              : 'bg-[#1D63DC]'
                        }`}
                        style={{ width: `${Math.max(2, task.progress)}%` }}
                      />
                    </div>
                  )}

                  {task.error && (
                    <p className="text-[11px] text-rose-600 flex items-center gap-1">
                      <AlertCircle className="w-3 h-3 shrink-0" />
                      <span className="truncate">{task.error}</span>
                    </p>
                  )}
                </div>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
}
