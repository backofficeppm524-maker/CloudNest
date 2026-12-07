import { ChevronRight } from 'lucide-react';
import type { BreadcrumbItem } from '../types/drive';

export function Breadcrumbs({
  items,
  onNavigate,
}: {
  items: BreadcrumbItem[];
  onNavigate: (folderId: string | null) => void;
}) {
  return (
    <nav className="flex items-center gap-1 text-sm overflow-x-auto py-1" aria-label="Breadcrumb">
      {items.map((item, idx) => {
        const isLast = idx === items.length - 1;
        return (
          <div key={item.id ?? 'root'} className="flex items-center gap-1 shrink-0">
            {idx > 0 && <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />}
            <button
              type="button"
              onClick={() => onNavigate(item.id)}
              disabled={isLast}
              className={`px-2 py-1 rounded-lg transition-colors whitespace-nowrap ${
                isLast
                  ? 'font-display font-semibold text-lg text-slate-900 cursor-default'
                  : 'text-slate-600 hover:text-[#1D63DC] hover:bg-blue-50/70 font-medium cursor-pointer'
              }`}
            >
              {item.name}
            </button>
          </div>
        );
      })}
    </nav>
  );
}
