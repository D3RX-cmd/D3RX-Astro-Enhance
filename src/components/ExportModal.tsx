import React, {useMemo, useState} from 'react';
import {Download, Share2, X} from 'lucide-react';
import type {AstroEditParams, AstroFormat, DecodedAstroImage} from '../engine/types';
import {processAstroImage} from '../engine/astroPipeline';
import {encodeAstroOutput} from '../engine/imageIO';

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  image: DecodedAstroImage | null;
  params: AstroEditParams;
}

export const ExportModal: React.FC<ExportModalProps> = ({isOpen, onClose, image, params}) => {
  const [format, setFormat] = useState<AstroFormat>('TIFF');
  const [tiffBits, setTiffBits] = useState<8 | 16>(16);
  const [fitsBitpix, setFitsBitpix] = useState<16 | -32>(16);
  const [jpegQuality, setJpegQuality] = useState(94);
  const [isExporting, setIsExporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const outputDims = useMemo(() => {
    if (!image) return {w: 0, h: 0};
    const cw = Math.max(1, Math.round(image.width * params.crop.w));
    const ch = Math.max(1, Math.round(image.height * params.crop.h));
    const rw = params.rotation === 90 || params.rotation === 270 ? ch : cw;
    const rh = params.rotation === 90 || params.rotation === 270 ? cw : ch;
    return {
      w: rw * params.upscaleFactor,
      h: rh * params.upscaleFactor,
    };
  }, [image, params]);

  if (!isOpen || !image) return null;

  const canWebShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const runExport = async (useShare: boolean) => {
    setIsExporting(true);
    setErrorMsg(null);
    // Yield to UI paint before CPU-intensive full-res upscale/export
    await new Promise((r) => setTimeout(r, 30));

    try {
      const result = processAstroImage(image.data, image.width, image.height, params, {
        skipUpscale: false,
      });

      const {blob, downloadName} = await encodeAstroOutput(result.data, result.width, result.height, {
        format,
        fileName: image.fileName,
        jpegQuality: jpegQuality / 100,
        tiffBitDepth: tiffBits,
        fitsBitpix,
        fitsHeaders: image.fitsHeaders,
      });

      if (useShare && navigator.share) {
        const file = new File([blob], downloadName, {type: blob.type || 'application/octet-stream'});
        if (navigator.canShare && navigator.canShare({files: [file]})) {
          await navigator.share({
            files: [file],
            title: downloadName,
          });
          setIsExporting(false);
          onClose();
          return;
        }
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = downloadName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      setIsExporting(false);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to export processed frame.');
      setIsExporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Export Processed Image"
    >
      <div className="w-full max-w-md overflow-hidden rounded-xl border border-slate-800 bg-[#0B0F17]">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Export Enhanced Frame</h2>
            <p className="mt-0.5 text-xs font-mono text-slate-400">
              Output: {outputDims.w} × {outputDims.h} px ({params.upscaleFactor}x {params.upscaleMethod})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isExporting}
            aria-label="Close Export Dialog"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div>
            <label className="mb-2 block text-xs font-medium text-slate-300">Output Format</label>
            <div className="grid grid-cols-4 gap-1.5 rounded-lg border border-slate-800 bg-[#07090E] p-1">
              {(['TIFF', 'FITS', 'PNG', 'JPEG'] as AstroFormat[]).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setFormat(fmt)}
                  className={`min-h-[40px] rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                    format === fmt
                      ? 'bg-cyan-500 text-slate-950'
                      : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-100'
                  }`}
                >
                  {fmt}
                </button>
              ))}
            </div>
          </div>

          {format === 'TIFF' && (
            <div>
              <label className="mb-2 block text-xs font-medium text-slate-300">TIFF Precision</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setTiffBits(16)}
                  className={`min-h-[44px] rounded-lg border px-3 text-xs font-medium transition-colors ${
                    tiffBits === 16
                      ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-800 bg-[#07090E] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  16-bit Lossless RGB
                </button>
                <button
                  type="button"
                  onClick={() => setTiffBits(8)}
                  className={`min-h-[44px] rounded-lg border px-3 text-xs font-medium transition-colors ${
                    tiffBits === 8
                      ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-800 bg-[#07090E] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  8-bit Standard RGB
                </button>
              </div>
            </div>
          )}

          {format === 'FITS' && (
            <div>
              <label className="mb-2 block text-xs font-medium text-slate-300">FITS BITPIX Encoding</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setFitsBitpix(16)}
                  className={`min-h-[44px] rounded-lg border px-3 text-xs font-medium transition-colors ${
                    fitsBitpix === 16
                      ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-800 bg-[#07090E] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  16-bit Integer (BZERO)
                </button>
                <button
                  type="button"
                  onClick={() => setFitsBitpix(-32)}
                  className={`min-h-[44px] rounded-lg border px-3 text-xs font-medium transition-colors ${
                    fitsBitpix === -32
                      ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-800 bg-[#07090E] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  32-bit IEEE Float
                </button>
              </div>
            </div>
          )}

          {format === 'JPEG' && (
            <div>
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="text-slate-300">JPEG Quality</span>
                <span className="font-mono text-cyan-300">{jpegQuality}%</span>
              </div>
              <input
                type="range"
                min={60}
                max={100}
                step={1}
                value={jpegQuality}
                onChange={(e) => setJpegQuality(Number(e.target.value))}
                className="astro-slider"
              />
            </div>
          )}

          {format === 'PNG' && (
            <p className="text-xs text-slate-400">
              Exports a lossless 8-bit sRGB PNG compatible with Windows Photos, Android Gallery, and web sharing.
            </p>
          )}

          {errorMsg && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-slate-800 bg-[#07090E] px-5 py-3.5">
          {canWebShare && (
            <button
              type="button"
              disabled={isExporting}
              onClick={() => runExport(true)}
              className="flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              <Share2 className="h-4 w-4" />
              Share
            </button>
          )}
          <button
            type="button"
            disabled={isExporting}
            onClick={() => runExport(false)}
            className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-60 whitespace-nowrap sm:flex-none"
          >
            <Download className="h-4 w-4" />
            {isExporting ? 'Rendering Full Frame...' : `Download ${format}`}
          </button>
        </div>
      </div>
    </div>
  );
};
