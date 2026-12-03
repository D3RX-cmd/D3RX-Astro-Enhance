import React, {useMemo, useState} from 'react';
import type {ImageStats} from '../engine/types';

interface HistogramPanelProps {
  stats: ImageStats | null;
  blackPoint: number;
  midtones: number;
  whitePoint: number;
}

export const HistogramPanel: React.FC<HistogramPanelProps> = ({
  stats,
  blackPoint,
  midtones,
  whitePoint,
}) => {
  const [logScale, setLogScale] = useState(true);
  const [showChannels, setShowChannels] = useState(true);

  const paths = useMemo(() => {
    if (!stats) return null;

    const mapVal = (v: number) => (logScale ? Math.log1p(v) : v);

    let maxPeak = 1;
    for (let i = 2; i < 254; i++) {
      const peak = showChannels
        ? Math.max(stats.histR[i], stats.histG[i], stats.histB[i])
        : stats.histL[i];
      const mapped = mapVal(peak);
      if (mapped > maxPeak) maxPeak = mapped;
    }
    if (maxPeak <= 0) maxPeak = 1;

    const buildPath = (hist: Uint32Array) => {
      const pts: string[] = ['M 0 64'];
      for (let i = 0; i < 256; i++) {
        const x = (i / 255) * 256;
        const norm = Math.min(1, mapVal(hist[i]) / maxPeak);
        const y = 64 - norm * 60;
        pts.push(`L ${x.toFixed(1)} ${y.toFixed(1)}`);
      }
      pts.push('L 256 64 Z');
      return pts.join(' ');
    };

    const buildStroke = (hist: Uint32Array) => {
      const pts: string[] = [];
      for (let i = 0; i < 256; i++) {
        const x = (i / 255) * 256;
        const norm = Math.min(1, mapVal(hist[i]) / maxPeak);
        const y = 64 - norm * 60;
        pts.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`);
      }
      return pts.join(' ');
    };

    return {
      rFill: buildPath(stats.histR),
      gFill: buildPath(stats.histG),
      bFill: buildPath(stats.histB),
      rStroke: buildStroke(stats.histR),
      gStroke: buildStroke(stats.histG),
      bStroke: buildStroke(stats.histB),
      lFill: buildPath(stats.histL),
      lStroke: buildStroke(stats.histL),
    };
  }, [stats, logScale, showChannels]);

  const bpX = Math.min(256, Math.max(0, blackPoint * 256));
  const wpX = Math.min(256, Math.max(0, whitePoint * 256));
  const midX = bpX + (wpX - bpX) * midtones;

  return (
    <div className="border-b border-slate-800/90 bg-[#0B0F17] p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-xs font-semibold tracking-wide text-slate-300">Histogram</span>
        <div className="flex items-center gap-1 rounded-md bg-slate-900 p-0.5 border border-slate-800">
          <button
            type="button"
            onClick={() => setShowChannels((v) => !v)}
            className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              showChannels ? 'bg-slate-800 text-cyan-300' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {showChannels ? 'RGB' : 'Lum'}
          </button>
          <button
            type="button"
            onClick={() => setLogScale((v) => !v)}
            className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              logScale ? 'bg-slate-800 text-cyan-300' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {logScale ? 'Log' : 'Linear'}
          </button>
        </div>
      </div>

      <div className="relative h-20 w-full overflow-hidden rounded border border-slate-800 bg-[#07090E]">
        {paths ? (
          <svg viewBox="0 0 256 64" preserveAspectRatio="none" className="h-full w-full">
            <line x1="64" y1="0" x2="64" y2="64" stroke="#1E293B" strokeWidth="0.6" />
            <line x1="128" y1="0" x2="128" y2="64" stroke="#1E293B" strokeWidth="0.6" />
            <line x1="192" y1="0" x2="192" y2="64" stroke="#1E293B" strokeWidth="0.6" />

            {showChannels ? (
              <>
                <path d={paths.rFill} fill="rgba(244,63,94,0.18)" />
                <path d={paths.gFill} fill="rgba(16,185,129,0.18)" />
                <path d={paths.bFill} fill="rgba(56,189,248,0.18)" />
                <path d={paths.rStroke} fill="none" stroke="rgba(244,63,94,0.85)" strokeWidth="1" />
                <path d={paths.gStroke} fill="none" stroke="rgba(16,185,129,0.85)" strokeWidth="1" />
                <path d={paths.bStroke} fill="none" stroke="rgba(56,189,248,0.85)" strokeWidth="1" />
              </>
            ) : (
              <>
                <path d={paths.lFill} fill="rgba(226,232,240,0.22)" />
                <path d={paths.lStroke} fill="none" stroke="#E2E8F0" strokeWidth="1.2" />
              </>
            )}

            {/* Tone markers */}
            <line x1={bpX} y1="0" x2={bpX} y2="64" stroke="#94A3B8" strokeWidth="1" strokeDasharray="2 2" />
            <line x1={midX} y1="0" x2={midX} y2="64" stroke="#06B6D4" strokeWidth="1" strokeDasharray="2 2" />
            <line x1={wpX} y1="0" x2={wpX} y2="64" stroke="#F59E0B" strokeWidth="1" strokeDasharray="2 2" />
          </svg>
        ) : (
          <div className="flex h-full items-center justify-center text-xs text-slate-500">No histogram data</div>
        )}
      </div>

      {stats && (
        <div className="mt-2.5 grid grid-cols-4 gap-2 text-[11px] font-mono">
          <div>
            <div className="text-slate-500">Median</div>
            <div className="text-slate-200">{(stats.median * 100).toFixed(2)}%</div>
          </div>
          <div>
            <div className="text-slate-500">Mean</div>
            <div className="text-slate-200">{(stats.mean * 100).toFixed(2)}%</div>
          </div>
          <div>
            <div className="text-slate-500">MAD</div>
            <div className="text-slate-200">{(stats.mad * 100).toFixed(2)}%</div>
          </div>
          <div>
            <div className="text-slate-500">Clip H/L</div>
            <div className={stats.clippedHighPct > 1.5 ? 'text-amber-400' : 'text-slate-200'}>
              {stats.clippedHighPct.toFixed(1)}%
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
