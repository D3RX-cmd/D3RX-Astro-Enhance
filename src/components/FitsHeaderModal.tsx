import React, {useMemo, useState} from 'react';
import {X, Search} from 'lucide-react';
import type {FitsHeaderEntry} from '../engine/types';

interface FitsHeaderModalProps {
  isOpen: boolean;
  onClose: () => void;
  fileName: string;
  headers: FitsHeaderEntry[];
}

export const FitsHeaderModal: React.FC<FitsHeaderModalProps> = ({isOpen, onClose, fileName, headers}) => {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return headers;
    return headers.filter(
      (h) =>
        h.key.toLowerCase().includes(q) ||
        h.value.toLowerCase().includes(q) ||
        h.comment.toLowerCase().includes(q)
    );
  }, [headers, query]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="FITS Header Inspector"
    >
      <div className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-800 bg-[#0B0F17]">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-100">FITS Header Inspector</h2>
            <p className="mt-0.5 truncate text-xs font-mono text-slate-400">
              {fileName} · {headers.length} keywords
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close FITS Header Inspector"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100 focus-visible:outline-2 focus-visible:outline-cyan-500"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="border-b border-slate-800 px-5 py-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter keywords (e.g. EXPTIME, FILTER, TELESCOP)..."
              className="w-full rounded-lg border border-slate-800 bg-[#07090E] py-2 pl-9 pr-3 text-sm text-slate-100 placeholder-slate-500 focus:border-cyan-500 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex-1 overflow-auto">
          {filtered.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-400">No FITS header cards match "{query}".</div>
          ) : (
            <table className="w-full border-collapse text-left text-xs font-mono">
              <thead className="sticky top-0 bg-[#0F141E] text-slate-400">
                <tr className="border-b border-slate-800">
                  <th className="px-4 py-2.5 font-medium">Keyword</th>
                  <th className="px-4 py-2.5 font-medium">Value</th>
                  <th className="hidden px-4 py-2.5 font-medium sm:table-cell">Comment</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filtered.map((entry, idx) => (
                  <tr key={`${entry.key}-${idx}`} className="hover:bg-slate-900/60">
                    <td className="px-4 py-2 font-semibold text-cyan-300 whitespace-nowrap">{entry.key}</td>
                    <td className="px-4 py-2 text-slate-100 break-all">{entry.value || '—'}</td>
                    <td className="hidden px-4 py-2 text-slate-400 sm:table-cell">{entry.comment || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};
