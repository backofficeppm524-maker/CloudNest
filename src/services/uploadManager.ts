import * as tus from 'tus-js-client';
import type { UploadTask } from '../types/drive';
import { apiUrl } from './api';

export interface TusUploadCallbacks {
  onTaskUpdate: (taskId: string, patch: Partial<UploadTask>) => void;
  onComplete: (taskId: string) => void;
}

export class ResumableUploadController {
  private activeUploads = new Map<string, tus.Upload>();
  private speedTrackers = new Map<string, { lastBytes: number; lastTime: number; emaSpeed: number }>();

  startTask(
    task: UploadTask,
    token: string,
    chunkSizeMb: number,
    callbacks: TusUploadCallbacks
  ) {
    const resolved = apiUrl('/api/tus');
    const endpoint = /^https?:\/\//i.test(resolved)
      ? resolved
      : `${window.location.origin}${resolved}`;
    const chunkSize = Math.max(1, chunkSizeMb) * 1024 * 1024;

    this.speedTrackers.set(task.id, {
      lastBytes: task.bytesUploaded,
      lastTime: Date.now(),
      emaSpeed: 0,
    });

    const upload = new tus.Upload(task.file, {
      endpoint,
      retryDelays: [0, 1500, 3000, 6000, 12000],
      chunkSize,
      removeFingerprintOnSuccess: true,
      headers: {
        Authorization: `Bearer ${token}`,
      },
      metadata: {
        filename: task.fileName,
        filetype: task.mimeType || 'application/octet-stream',
        folderId: task.folderId || 'null',
        relativePath: task.relativePath || task.fileName,
      },
      onError: (err) => {
        const message = err?.message || 'Upload failed';
        callbacks.onTaskUpdate(task.id, {
          status: 'failed',
          error: message,
          speedBps: 0,
          etaSeconds: null,
        });
      },
      onProgress: (bytesUploaded, bytesTotal) => {
        const now = Date.now();
        const tracker = this.speedTrackers.get(task.id) || {
          lastBytes: 0,
          lastTime: now,
          emaSpeed: 0,
        };

        const dt = (now - tracker.lastTime) / 1000;
        let speedBps = tracker.emaSpeed;
        if (dt >= 0.35) {
          const instantSpeed = Math.max(0, (bytesUploaded - tracker.lastBytes) / dt);
          speedBps =
            tracker.emaSpeed > 0 ? tracker.emaSpeed * 0.65 + instantSpeed * 0.35 : instantSpeed;
          tracker.lastBytes = bytesUploaded;
          tracker.lastTime = now;
          tracker.emaSpeed = speedBps;
          this.speedTrackers.set(task.id, tracker);
        }

        const remaining = Math.max(0, bytesTotal - bytesUploaded);
        const etaSeconds = speedBps > 0 ? remaining / speedBps : null;
        const progress = bytesTotal > 0 ? Math.min(100, (bytesUploaded / bytesTotal) * 100) : 100;

        callbacks.onTaskUpdate(task.id, {
          status: 'uploading',
          bytesUploaded,
          progress,
          speedBps,
          etaSeconds,
          tusUrl: upload.url || undefined,
          error: undefined,
        });
      },
      onSuccess: () => {
        this.activeUploads.delete(task.id);
        this.speedTrackers.delete(task.id);
        callbacks.onTaskUpdate(task.id, {
          status: 'completed',
          bytesUploaded: task.fileSize,
          progress: 100,
          speedBps: 0,
          etaSeconds: 0,
        });
        callbacks.onComplete(task.id);
      },
    });

    this.activeUploads.set(task.id, upload);
    callbacks.onTaskUpdate(task.id, { status: 'uploading', error: undefined });

    upload.findPreviousUploads().then((previousUploads) => {
      if (previousUploads.length > 0) {
        upload.resumeFromPreviousUpload(previousUploads[0]);
      }
      upload.start();
    });
  }

  pauseTask(taskId: string) {
    const upload = this.activeUploads.get(taskId);
    if (upload) {
      upload.abort(false);
    }
  }

  cancelTask(taskId: string) {
    const upload = this.activeUploads.get(taskId);
    if (upload) {
      upload.abort(true);
      this.activeUploads.delete(taskId);
    }
    this.speedTrackers.delete(taskId);
  }
}
