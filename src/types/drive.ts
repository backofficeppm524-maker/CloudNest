export type UserRole = 'admin' | 'user';

export type FileCategory =
  | 'document'
  | 'image'
  | 'video'
  | 'audio'
  | 'pdf'
  | 'archive'
  | 'other';

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  role: UserRole;
  isActive: boolean;
  storageQuotaBytes: number;
  createdAt: string;
  updatedAt: string;
}

export interface StorageUsage {
  userId: string;
  usedBytes: number;
  quotaBytes: number;
  documentsBytes: number;
  imagesBytes: number;
  videosBytes: number;
  audioBytes: number;
  pdfsBytes: number;
  archivesBytes: number;
  otherBytes: number;
  fileCount: number;
  updatedAt: string;
}

export interface UserSettings {
  userId: string;
  defaultView: 'grid' | 'list';
  sortBy: 'name' | 'updated_at' | 'created_at' | 'size_bytes' | 'category';
  sortOrder: 'asc' | 'desc';
  uploadConcurrency: number;
  chunkSizeMb: number;
  notifyOnShare: boolean;
  notifyOnQuotaWarning: boolean;
}

export interface DriveFolder {
  id: string;
  ownerId: string;
  ownerName?: string;
  parentId: string | null;
  name: string;
  color: string;
  isTrashed: boolean;
  trashedAt: string | null;
  isStarred: boolean;
  createdAt: string;
  updatedAt: string;
  itemCount?: number;
  permission?: 'owner' | 'editor' | 'viewer';
}

export interface DriveFile {
  id: string;
  ownerId: string;
  ownerName?: string;
  folderId: string | null;
  name: string;
  extension: string;
  mimeType: string;
  category: FileCategory;
  sizeBytes: number;
  isTrashed: boolean;
  trashedAt: string | null;
  isStarred: boolean;
  lastAccessedAt: string;
  createdAt: string;
  updatedAt: string;
  permission?: 'owner' | 'editor' | 'viewer';
}

export interface BreadcrumbItem {
  id: string | null;
  name: string;
}

export interface FileShareRecord {
  id: string;
  itemType: 'file' | 'folder';
  fileId: string | null;
  folderId: string | null;
  ownerId: string;
  sharedWithUserId: string | null;
  sharedWithEmail: string | null;
  sharedWithName?: string | null;
  permission: 'viewer' | 'editor';
  accessMode: 'restricted' | 'anyone_with_link';
  shareToken: string | null;
  hasPassword: boolean;
  expiresAt: string | null;
  isRevoked: boolean;
  createdAt: string;
}

export interface ActivityLog {
  id: string;
  userId: string | null;
  userName?: string;
  userEmail?: string;
  action: string;
  targetType: string;
  targetId: string | null;
  targetName: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export type NavSection =
  | 'my-drive'
  | 'shared'
  | 'recent'
  | 'starred'
  | 'trash'
  | 'storage'
  | 'settings'
  | 'admin';

export type UploadStatus =
  | 'queued'
  | 'uploading'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface UploadTask {
  id: string;
  file: File;
  fileName: string;
  fileSize: number;
  mimeType: string;
  folderId: string | null;
  relativePath: string;
  status: UploadStatus;
  bytesUploaded: number;
  progress: number;
  speedBps: number;
  etaSeconds: number | null;
  error?: string;
  tusUrl?: string;
  createdAt: number;
}
