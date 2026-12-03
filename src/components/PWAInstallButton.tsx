import React, {useState} from 'react';
import {usePWAInstall} from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC<{className?: string}> = ({className = ''}) => {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`text-sm font-medium text-cyan-300 hover:text-cyan-200 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 ${className}`}
      >
        Install App
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          className={`text-sm font-medium text-slate-300 hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 ${className}`}
        >
          Install App
        </button>

        {showGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
            <div className="w-full max-w-sm rounded-xl border border-slate-800 bg-[#0B0F17] p-6">
              <h3 className="text-base font-semibold text-slate-100">Install D3RX Astro Enhance</h3>
              <p className="mt-2 text-sm text-slate-300 leading-relaxed">
                Tap Share in your browser toolbar, then select Add to Home Screen for standalone offline access.
              </p>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="mt-4 min-h-[44px] w-full rounded-lg bg-cyan-500 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
