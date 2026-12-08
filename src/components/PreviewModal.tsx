import React, { useEffect, useState } from 'react';
import {
  X,
  Download,
  Share2,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  FileWarning,
  ChevronLeft,
  ChevronRight,
  Music,
} from 'lucide-react';
import * as mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import DOMPurify from 'dompurify';
import type { DriveFile } from '../types/drive';
import { apiFetch, apiUrl } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { formatBytes, formatDateTime } from '../utils/format';
import { FileTypeIcon } from './FileIcon';

interface PreviewModalProps {
  file: DriveFile;
  onClose: () => void;
  onShare: (file: DriveFile) => void;
  /** Optional pre-signed URLs when previewing from a public share page */
  publicSignedUrl?: string;
  publicDownloadUrl?: string;
}

function renderSafeDomNodes(node: Node, keyPrefix: string): React.ReactNode {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return null;

  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  const allowedTags = new Set([
    'p',
    'h1',
    'h2',
    'h3',
    'h4',
    'strong',
    'b',
    'em',
    'i',
    'u',
    'ul',
    'ol',
    'li',
    'table',
    'thead',
    'tbody',
    'tr',
    'th',
    'td',
    'br',
    'blockquote',
  ]);

  const children = Array.from(el.childNodes).map((child, idx) =>
    renderSafeDomNodes(child, `${keyPrefix}-${idx}`)
  );

  if (!allowedTags.has(tag)) {
    return <React.Fragment key={keyPrefix}>{children}</React.Fragment>;
  }

  const classMap: Record<string, string> = {
    h1: 'text-2xl font-bold text-slate-900 mt-4 mb-2',
    h2: 'text-xl font-semibold text-slate-900 mt-4 mb-2',
    h3: 'text-lg font-semibold text-slate-800 mt-3 mb-1.5',
    p: 'text-sm text-slate-700 leading-relaxed mb-2.5',
    ul: 'list-disc pl-5 mb-3 space-y-1 text-sm text-slate-700',
    ol: 'list-decimal pl-5 mb-3 space-y-1 text-sm text-slate-700',
    table: 'w-full border-collapse border border-slate-200 my-4 text-xs',
    th: 'border border-slate-200 bg-slate-50 px-3 py-2 text-left font-semibold text-slate-800',
    td: 'border border-slate-200 px-3 py-2 text-slate-700',
    blockquote: 'border-slate-300 bg-slate-50 px-4 py-2 rounded-lg text-sm text-slate-600 my-3',
  };

  if (tag === 'br') return <br key={keyPrefix} />;
  return React.createElement(
    tag,
    { key: keyPrefix, className: classMap[tag] || undefined },
    children
  );
}

export function PreviewModal({
  file,
  onClose,
  onShare,
  publicSignedUrl,
  publicDownloadUrl,
}: PreviewModalProps) {
  const { token } = useAuth();
  const [signedUrl, setSignedUrl] = useState<string | null>(publicSignedUrl || null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(publicDownloadUrl || null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);

  // Parsed rich document states
  const [textContent, setTextContent] = useState<string | null>(null);
  const [docxNodes, setDocxNodes] = useState<React.ReactNode | null>(null);
  const [sheets, setSheets] = useState<Array<{ name: string; rows: string[][] }> | null>(null);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [slides, setSlides] = useState<string[][] | null>(null);
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);

  const ext = file.extension.toLowerCase();
  const isImage = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'bmp'].includes(ext);
  const isPdf = ext === 'pdf' || file.mimeType === 'application/pdf';
  const isVideo = ['mp4', 'webm'].includes(ext) || file.mimeType.startsWith('video/');
  const isAudio = ['mp3', 'wav', 'ogg', 'm4a'].includes(ext) || file.mimeType.startsWith('audio/');
  const isText = ['txt', 'md', 'json', 'csv', 'log', 'xml', 'js', 'ts', 'css', 'html'].includes(ext);
  const isDocx = ext === 'docx';
  const isXlsx = ['xlsx', 'xls'].includes(ext);
  const isPptx = ext === 'pptx';

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError(null);

      try {
        let viewUrl = publicSignedUrl ? apiUrl(publicSignedUrl) : null;
        let dlUrl = publicDownloadUrl ? apiUrl(publicDownloadUrl) : null;

        if (!viewUrl && token) {
          const [vRes, dRes] = await Promise.all([
            apiFetch<{ url: string }>(
              `/api/files/${file.id}/signed-url`,
              { method: 'POST', body: JSON.stringify({ download: false }) },
              token
            ),
            apiFetch<{ url: string }>(
              `/api/files/${file.id}/signed-url`,
              { method: 'POST', body: JSON.stringify({ download: true }) },
              token
            ),
          ]);
          viewUrl = apiUrl(vRes.url);
          dlUrl = apiUrl(dRes.url);
        }

        if (!viewUrl) {
          throw new Error('Unable to obtain signed URL for this file.');
        }

        if (cancelled) return;
        setSignedUrl(viewUrl);
        setDownloadUrl(dlUrl || `${viewUrl}&download=1`);

        if (isText) {
          const resp = await fetch(viewUrl);
          if (!resp.ok) throw new Error('Failed to load text content');
          const txt = await resp.text();
          if (!cancelled) setTextContent(txt.slice(0, 500_000));
        } else if (isDocx) {
          const resp = await fetch(viewUrl);
          const buf = await resp.arrayBuffer();
          const result = await mammoth.convertToHtml({ arrayBuffer: buf });
          const cleanFragment = DOMPurify.sanitize(result.value, {
            RETURN_DOM_FRAGMENT: true,
          }) as DocumentFragment;
          const nodes = Array.from(cleanFragment.childNodes).map((n, i) =>
            renderSafeDomNodes(n, `docx-${i}`)
          );
          if (!cancelled) setDocxNodes(nodes);
        } else if (isXlsx) {
          const resp = await fetch(viewUrl);
          const buf = await resp.arrayBuffer();
          const workbook = XLSX.read(buf, { type: 'array' });
          const parsed = workbook.SheetNames.map((name) => {
            const ws = workbook.Sheets[name];
            const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' }) as unknown[][];
            return {
              name,
              rows: rows.slice(0, 500).map((r) => r.map((cell) => String(cell ?? ''))),
            };
          });
          if (!cancelled) setSheets(parsed);
        } else if (isPptx) {
          const resp = await fetch(viewUrl);
          const buf = await resp.arrayBuffer();
          const zip = await JSZip.loadAsync(buf);
          const slideFiles = Object.keys(zip.files)
            .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
            .sort((a, b) => {
              const na = parseInt(a.match(/\d+/)?.[0] || '0', 10);
              const nb = parseInt(b.match(/\d+/)?.[0] || '0', 10);
              return na - nb;
            });

          const parsedSlides: string[][] = [];
          const parser = new DOMParser();
          for (const pathKey of slideFiles) {
            const xmlText = await zip.files[pathKey].async('text');
            const doc = parser.parseFromString(xmlText, 'application/xml');
            const paragraphs = Array.from(doc.getElementsByTagName('a:p'));
            const lines = paragraphs
              .map((p) =>
                Array.from(p.getElementsByTagName('a:t'))
                  .map((t) => t.textContent || '')
                  .join('')
                  .trim()
              )
              .filter(Boolean);
            parsedSlides.push(lines.length > 0 ? lines : ['(Empty slide)']);
          }
          if (!cancelled) setSlides(parsedSlides);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Preview could not be loaded');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [file.id, token, publicSignedUrl, publicDownloadUrl, isText, isDocx, isXlsx, isPptx]);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/85 flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${file.name}`}
    >
      {/* Top Preview Bar */}
      <div className="h-16 px-4 sm:px-6 bg-slate-900 border-b border-slate-800 text-white flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-slate-800 flex items-center justify-center shrink-0">
            <FileTypeIcon category={file.category} extension={file.extension} className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-white truncate">{file.name}</h2>
            <p className="text-xs text-slate-400 tabular-nums truncate">
              {formatBytes(file.sizeBytes)} · Modified {formatDateTime(file.updatedAt)}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isImage && (
            <div className="hidden sm:flex items-center gap-1 mr-2 bg-slate-800 rounded-lg p-1">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}
                className="p-1.5 rounded text-slate-300 hover:text-white hover:bg-slate-700 cursor-pointer"
                title="Zoom out"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="text-xs px-2 tabular-nums text-slate-300">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(3, z + 0.25))}
                className="p-1.5 rounded text-slate-300 hover:text-white hover:bg-slate-700 cursor-pointer"
                title="Zoom in"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                className="p-1.5 rounded text-slate-300 hover:text-white hover:bg-slate-700 cursor-pointer"
                title="Reset zoom"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {!publicSignedUrl && (
            <button
              type="button"
              onClick={() => onShare(file)}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-white transition-colors cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Share</span>
            </button>
          )}

          {downloadUrl && (
            <a
              href={downloadUrl}
              download={file.name}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1D63DC] hover:bg-blue-600 text-xs font-semibold text-white transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download</span>
            </a>
          )}

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            aria-label="Close preview"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Preview Viewport */}
      <div className="flex-1 overflow-auto flex items-center justify-center p-4 sm:p-8">
        {loading ? (
          <div className="text-center text-slate-300 text-sm">Loading secure preview...</div>
        ) : error ? (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 max-w-md text-center">
            <FileWarning className="w-10 h-10 text-amber-400 mx-auto mb-3" />
            <p className="text-sm font-medium text-white mb-1">Preview Unavailable</p>
            <p className="text-xs text-slate-400 mb-5">{error}</p>
            {downloadUrl && (
              <a
                href={downloadUrl}
                download={file.name}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#1D63DC] text-white text-xs font-semibold"
              >
                <Download className="w-4 h-4" />
                Download File
              </a>
            )}
          </div>
        ) : isImage && signedUrl ? (
          <div className="max-w-full max-h-full overflow-auto flex items-center justify-center">
            <img
              src={signedUrl}
              alt={file.name}
              referrerPolicy="no-referrer"
              style={{ transform: `scale(${zoom})`, transformOrigin: 'center' }}
              className="max-h-[82vh] max-w-full rounded-lg shadow-2xl transition-transform duration-150 object-contain"
            />
          </div>
        ) : isPdf && signedUrl ? (
          <iframe
            src={signedUrl}
            title={file.name}
            className="w-full max-w-5xl h-[84vh] bg-white rounded-xl shadow-2xl border border-slate-700"
          />
        ) : isVideo && signedUrl ? (
          <video
            src={signedUrl}
            controls
            autoPlay={false}
            className="max-w-5xl w-full max-h-[82vh] rounded-xl bg-black shadow-2xl"
          />
        ) : isAudio && signedUrl ? (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 w-full max-w-md text-center shadow-2xl">
            <div className="w-16 h-16 rounded-2xl bg-[#1D63DC]/20 text-sky-400 flex items-center justify-center mx-auto mb-4">
              <Music className="w-8 h-8" />
            </div>
            <h3 className="text-base font-semibold text-white mb-1 truncate">{file.name}</h3>
            <p className="text-xs text-slate-400 mb-6 tabular-nums">
              {formatBytes(file.sizeBytes)}
            </p>
            <audio src={signedUrl} controls className="w-full" />
          </div>
        ) : isText && textContent !== null ? (
          <div className="w-full max-w-4xl bg-white rounded-xl shadow-2xl overflow-hidden border border-slate-200 max-h-[82vh] flex flex-col">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-mono text-slate-500">
              {file.name}
            </div>
            <pre className="p-6 text-xs sm:text-sm font-mono text-slate-800 overflow-auto whitespace-pre-wrap leading-relaxed">
              {textContent}
            </pre>
          </div>
        ) : isDocx && docxNodes ? (
          <div className="w-full max-w-3xl bg-white rounded-xl shadow-2xl p-8 sm:p-12 max-h-[82vh] overflow-y-auto">
            {docxNodes}
          </div>
        ) : isXlsx && sheets ? (
          <div className="w-full max-w-5xl bg-white rounded-xl shadow-2xl overflow-hidden max-h-[82vh] flex flex-col">
            <div className="flex items-center gap-1 px-3 py-2 bg-slate-100 border-b border-slate-200 overflow-x-auto">
              {sheets.map((s, idx) => (
                <button
                  key={s.name}
                  type="button"
                  onClick={() => setActiveSheetIdx(idx)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                    activeSheetIdx === idx
                      ? 'bg-white text-[#1D63DC] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {s.name}
                </button>
              ))}
            </div>
            <div className="overflow-auto flex-1">
              <table className="w-full border-collapse text-xs">
                <tbody>
                  {(sheets[activeSheetIdx]?.rows || []).map((row, rIdx) => (
                    <tr key={rIdx} className={rIdx === 0 ? 'bg-slate-50 font-semibold' : 'hover:bg-slate-50'}>
                      {row.map((cell, cIdx) => (
                        <td
                          key={cIdx}
                          className="border border-slate-200 px-3 py-2 text-slate-700 whitespace-nowrap"
                        >
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : isPptx && slides ? (
          <div className="w-full max-w-4xl flex flex-col items-center gap-4">
            <div className="w-full bg-white rounded-xl shadow-2xl p-8 sm:p-12 min-h-[380px] flex flex-col justify-center">
              <p className="text-xs font-medium text-slate-400 mb-4 tabular-nums">
                Slide {activeSlideIdx + 1} of {slides.length}
              </p>
              <div className="space-y-3">
                {(slides[activeSlideIdx] || []).map((line, idx) => (
                  <p
                    key={idx}
                    className={
                      idx === 0
                        ? 'text-2xl font-display font-bold text-slate-900'
                        : 'text-base text-slate-700'
                    }
                  >
                    {line}
                  </p>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-3 text-white">
              <button
                type="button"
                disabled={activeSlideIdx === 0}
                onClick={() => setActiveSlideIdx((i) => Math.max(0, i - 1))}
                className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-xs tabular-nums">
                {activeSlideIdx + 1} / {slides.length}
              </span>
              <button
                type="button"
                disabled={activeSlideIdx >= slides.length - 1}
                onClick={() => setActiveSlideIdx((i) => Math.min(slides.length - 1, i + 1))}
                className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        ) : (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 max-w-md text-center">
            <FileTypeIcon
              category={file.category}
              extension={file.extension}
              className="w-12 h-12 mx-auto mb-3"
            />
            <h3 className="text-sm font-semibold text-white mb-1">{file.name}</h3>
            <p className="text-xs text-slate-400 mb-5">
              Inline preview is not available for .{file.extension || 'binary'} files. Download to open locally.
            </p>
            {downloadUrl && (
              <a
                href={downloadUrl}
                download={file.name}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#1D63DC] hover:bg-blue-600 text-white text-xs font-semibold"
              >
                <Download className="w-4 h-4" />
                Download ({formatBytes(file.sizeBytes)})
              </a>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
