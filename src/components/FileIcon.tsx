import {
  FileText,
  FileImage,
  FileVideo,
  FileAudio,
  FileArchive,
  FileSpreadsheet,
  Presentation,
  FileCode2,
  File,
  Folder,
} from 'lucide-react';
import type { FileCategory } from '../types/drive';

export function FileTypeIcon({
  category,
  extension,
  className = 'w-5 h-5',
}: {
  category: FileCategory | string;
  extension?: string;
  className?: string;
}) {
  const ext = (extension || '').toLowerCase();

  if (['xls', 'xlsx', 'csv'].includes(ext)) {
    return <FileSpreadsheet className={`${className} text-emerald-600`} />;
  }
  if (['ppt', 'pptx'].includes(ext)) {
    return <Presentation className={`${className} text-amber-600`} />;
  }
  if (['json', 'xml', 'js', 'ts', 'tsx', 'html', 'css', 'py'].includes(ext)) {
    return <FileCode2 className={`${className} text-indigo-600`} />;
  }

  switch (category) {
    case 'pdf':
      return <FileText className={`${className} text-rose-600`} />;
    case 'document':
      return <FileText className={`${className} text-[#1D63DC]`} />;
    case 'image':
      return <FileImage className={`${className} text-sky-600`} />;
    case 'video':
      return <FileVideo className={`${className} text-violet-600`} />;
    case 'audio':
      return <FileAudio className={`${className} text-teal-600`} />;
    case 'archive':
      return <FileArchive className={`${className} text-amber-700`} />;
    default:
      return <File className={`${className} text-slate-500`} />;
  }
}

export function FolderTypeIcon({
  color = '#1D63DC',
  className = 'w-5 h-5',
}: {
  color?: string;
  className?: string;
}) {
  return <Folder className={className} style={{ color }} fill="currentColor" fillOpacity={0.18} />;
}
