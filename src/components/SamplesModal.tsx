import React from 'react';
import {X} from 'lucide-react';

export interface SampleFrameOption {
  id: string;
  title: string;
  subtitle: string;
  formatLabel: string;
  type: 'url' | 'fits-nebula';
  url?: string;
  fileName: string;
  autoStretchRecommended?: boolean;
}

export const SAMPLE_FRAMES: SampleFrameOption[] = [
  {
    id: 'orion-jpg',
    title: 'Orion Nebula (M42)',
    subtitle: 'Deep-sky emission clouds · 4:3 optical frame',
    formatLabel: 'JPEG · 8-bit',
    type: 'url',
    url: '/src/assets/images/sample_orion_nebula_1796301173779.jpg',
    fileName: 'M42_Orion_Nebula.jpg',
  },
  {
    id: 'andromeda-jpg',
    title: 'Andromeda Galaxy (M31)',
    subtitle: 'Spiral dust lanes & galactic core · Widefield',
    formatLabel: 'JPEG · 8-bit',
    type: 'url',
    url: '/src/assets/images/sample_andromeda_galaxy_1796301174092.jpg',
    fileName: 'M31_Andromeda_Galaxy.jpg',
  },
  {
    id: 'lunar-jpg',
    title: 'Lunar Terminator',
    subtitle: 'High-contrast crater ridges · Planetary detail',
    formatLabel: 'JPEG · 8-bit',
    type: 'url',
    url: '/src/assets/images/sample_lunar_craters_1796301173924.jpg',
    fileName: 'Lunar_Terminator.jpg',
  },
  {
    id: 'linear-fits',
    title: 'M42 Linear Exposure',
    subtitle: 'Unstretched 16-bit FITS with sky gradient & headers',
    formatLabel: 'FITS · 16-bit',
    type: 'fits-nebula',
    fileName: 'M42_Linear_16bit.fits',
    autoStretchRecommended: true,
  },
];

interface SamplesModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectSample: (sample: SampleFrameOption) => void;
}

export const SamplesModal: React.FC<SamplesModalProps> = ({isOpen, onClose, onSelectSample}) => {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Load Sample Frame"
    >
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-800 bg-[#0B0F17]">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Sample Astro Frames</h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Load a reference exposure to test stretching, gradient extraction, and upscaling
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Sample Frames"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100 focus-visible:outline-2 focus-visible:outline-cyan-500"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 overflow-y-auto p-5 sm:grid-cols-2">
          {SAMPLE_FRAMES.map((sample) => (
            <button
              key={sample.id}
              type="button"
              onClick={() => {
                onSelectSample(sample);
                onClose();
              }}
              className="group flex flex-col overflow-hidden rounded-lg border border-slate-800 bg-[#07090E] text-left transition-colors hover:border-cyan-500/70 focus-visible:outline-2 focus-visible:outline-cyan-500"
            >
              <div className="relative aspect-[4/3] w-full overflow-hidden bg-slate-950">
                {sample.url ? (
                  <img
                    src={sample.url}
                    alt={sample.title}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#07090E] via-[#0B1524] to-[#0E1B2E] p-4 text-center">
                    <svg className="mb-2 h-10 w-10 text-cyan-400" viewBox="0 0 48 48" fill="none">
                      <circle cx="24" cy="24" r="18" stroke="currentColor" strokeWidth="1.5" strokeDasharray="4 3" />
                      <circle cx="24" cy="24" r="7" stroke="currentColor" strokeWidth="1.5" />
                      <circle cx="33" cy="14" r="1.5" fill="#F59E0B" />
                      <circle cx="15" cy="31" r="1.2" fill="#F1F5F9" />
                    </svg>
                    <span className="text-xs font-mono text-cyan-300">16-bit Linear FITS Binary</span>
                    <span className="mt-1 text-[11px] text-slate-400">480 × 360 · 3-Plane RGB Cube</span>
                  </div>
                )}
              </div>
              <div className="p-3.5">
                <div className="text-sm font-semibold text-slate-100 group-hover:text-cyan-300 transition-colors">
                  {sample.title}
                </div>
                <div className="mt-1 flex items-center gap-2 text-xs text-slate-400">
                  <span className="font-mono text-cyan-400">{sample.formatLabel}</span>
                  <span aria-hidden="true">·</span>
                  <span className="truncate">{sample.subtitle}</span>
                </div>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
