import React, { createContext, useContext, useState, useRef, useEffect, useCallback } from 'react';
import { ResumableUploadController } from '../services/uploadManager';
import { useAuth } from './AuthContext';
import type { UploadTask } from '../types/drive';

interface UploadContextValue {
  tasks: UploadTask[];
  isPanelOpen: boolean;
  setIsPanelOpen: (open: boolean) => void;
  enqueueFiles: (
    items: Array<{ file: File; relativePath?: string }>,
    folderId: string | null
  ) => void;
  pauseUpload: (taskId: string) => void;
  resumeUpload: (taskId: string) => void;
  retryUpload: (taskId: string) => void;
  cancelUpload: (taskId: string) => void;
  clearCompleted: () => void;
  uploadVersion: number;
}

const UploadContext = createContext<UploadContextValue | null>(null);

export function UploadProvider({ children }: { children: React.ReactNode }) {
  const { token, settings, refreshMe } = useAuth();
  const [tasks, setTasks] = useState<UploadTask[]>([]);
  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const [uploadVersion, setUploadVersion] = useState(0);

  const controllerRef = useRef(new ResumableUploadController());
  const tasksRef = useRef<UploadTask[]>([]);
  tasksRef.current = tasks;

  const updateTask = useCallback((taskId: string, patch: Partial<UploadTask>) => {
    setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, ...patch } : t)));
  }, []);

  const processQueue = useCallback(() => {
    if (!token) return;
    const maxConcurrency = settings?.uploadConcurrency || 3;
    const chunkSizeMb = settings?.chunkSizeMb || 6;

    const currentTasks = tasksRef.current;
    const activeCount = currentTasks.filter((t) => t.status === 'uploading').length;
    const availableSlots = Math.max(0, maxConcurrency - activeCount);
    if (availableSlots === 0) return;

    const queued = currentTasks.filter((t) => t.status === 'queued').slice(0, availableSlots);
    for (const task of queued) {
      controllerRef.current.startTask(task, token, chunkSizeMb, {
        onTaskUpdate: updateTask,
        onComplete: () => {
          setUploadVersion((v) => v + 1);
          refreshMe();
        },
      });
    }
  }, [token, settings, updateTask, refreshMe]);

  useEffect(() => {
    processQueue();
  }, [tasks, processQueue]);

  const enqueueFiles = useCallback(
    (items: Array<{ file: File; relativePath?: string }>, folderId: string | null) => {
      if (items.length === 0) return;
      const newTasks: UploadTask[] = items.map(({ file, relativePath }) => ({
        id: crypto.randomUUID(),
        file,
        fileName: file.name,
        fileSize: file.size,
        mimeType: file.type || 'application/octet-stream',
        folderId,
        relativePath: relativePath || file.webkitRelativePath || file.name,
        status: 'queued',
        bytesUploaded: 0,
        progress: 0,
        speedBps: 0,
        etaSeconds: null,
        createdAt: Date.now(),
      }));

      setTasks((prev) => [...newTasks, ...prev]);
      setIsPanelOpen(true);
    },
    []
  );

  const pauseUpload = useCallback(
    (taskId: string) => {
      controllerRef.current.pauseTask(taskId);
      updateTask(taskId, { status: 'paused', speedBps: 0, etaSeconds: null });
    },
    [updateTask]
  );

  const resumeUpload = useCallback(
    (taskId: string) => {
      updateTask(taskId, { status: 'queued', error: undefined });
    },
    [updateTask]
  );

  const retryUpload = useCallback(
    (taskId: string) => {
      updateTask(taskId, { status: 'queued', error: undefined });
    },
    [updateTask]
  );

  const cancelUpload = useCallback(
    (taskId: string) => {
      controllerRef.current.cancelTask(taskId);
      updateTask(taskId, { status: 'cancelled', speedBps: 0, etaSeconds: null });
      setTasks((prev) => prev.filter((t) => t.id !== taskId));
    },
    [updateTask]
  );

  const clearCompleted = useCallback(() => {
    setTasks((prev) => prev.filter((t) => t.status !== 'completed'));
  }, []);

  return (
    <UploadContext.Provider
      value={{
        tasks,
        isPanelOpen,
        setIsPanelOpen,
        enqueueFiles,
        pauseUpload,
        resumeUpload,
        retryUpload,
        cancelUpload,
        clearCompleted,
        uploadVersion,
      }}
    >
      {children}
    </UploadContext.Provider>
  );
}

export function useUpload() {
  const ctx = useContext(UploadContext);
  if (!ctx) throw new Error('useUpload must be used inside UploadProvider');
  return ctx;
}
