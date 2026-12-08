import { useEffect, useRef, useState } from 'react';
import { apiFetch, apiUrl } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import type { DriveFile } from '../types/drive';
import { FileTypeIcon } from './FileIcon';

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif']);

export function FileThumbnail({
  file,
  className = 'w-12 h-12',
}: {
  file: DriveFile;
  className?: string;
}) {
  const { token } = useAuth();
  const containerRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const isImage = IMAGE_EXTENSIONS.has(file.extension.toLowerCase());

  useEffect(() => {
    if (!isImage || !containerRef.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '120px' }
    );
    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, [isImage]);

  useEffect(() => {
    if (!isImage || !visible || !token || file.isTrashed) return;
    let cancelled = false;
    apiFetch<{ url: string }>(
      `/api/files/${file.id}/signed-url`,
      { method: 'POST', body: JSON.stringify({ download: false }) },
      token
    )
      .then((res) => {
        if (!cancelled) setThumbUrl(apiUrl(res.url));
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [isImage, visible, token, file.id, file.isTrashed]);

  return (
    <div
      ref={containerRef}
      className={`${className} rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-center overflow-hidden shrink-0`}
    >
      {isImage && thumbUrl && !failed ? (
        <img
          src={thumbUrl}
          alt={file.name}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <FileTypeIcon category={file.category} extension={file.extension} className="w-6 h-6" />
      )}
    </div>
  );
}
