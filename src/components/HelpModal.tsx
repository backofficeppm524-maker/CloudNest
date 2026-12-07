import { X, UploadCloud, FolderTree, Shield, Eye } from 'lucide-react';

export function HelpModal({ onClose }: { onClose: () => void }) {
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <h2 className="font-display font-semibold text-base text-slate-900">
            MY CLOUD DRIVE Guide
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5 text-sm text-slate-600">
          <div className="flex gap-3">
            <UploadCloud className="w-5 h-5 text-[#1D63DC] shrink-0 mt-0.5" />
            <div>
              <h3 className="font-semibold text-slate-900 text-sm">Resumable Large Uploads</h3>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                Files upload in resilient chunks via TUS protocol directly to storage. You can pause, resume, or retry interrupted uploads anytime from the bottom-right queue.
              </p>
            </div>
          </div>

          <div className="flex gap-3">
            <FolderTree className="w-5 h-5 text-[#1D63DC] shrink-0 mt-0.5" />
            <div>
              <h3 className="font-semibold text-slate-900 text-sm">Drag & Drop Folders</h3>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                Drop entire directories anywhere onto My Drive or use Upload Folder to preserve your nested folder structure automatically.
              </p>
            </div>
          </div>

          <div className="flex gap-3">
            <Eye className="w-5 h-5 text-[#1D63DC] shrink-0 mt-0.5" />
            <div>
              <h3 className="font-semibold text-slate-900 text-sm">Rich Document & Media Preview</h3>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                Preview PDF, DOCX, XLSX, PPTX, TXT, images (JPG, PNG, WEBP, GIF), and streaming MP4/WEBM video or MP3/WAV audio using short-lived signed URLs.
              </p>
            </div>
          </div>

          <div className="flex gap-3">
            <Shield className="w-5 h-5 text-[#1D63DC] shrink-0 mt-0.5" />
            <div>
              <h3 className="font-semibold text-slate-900 text-sm">Private Sharing & Passwords</h3>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                Share with registered users (Viewer/Editor) or create expiring, password-protected public links that can be revoked immediately.
              </p>
            </div>
          </div>
        </div>

        <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-100 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-[#1D63DC] text-white text-sm font-semibold cursor-pointer"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
