import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  SplitSquareHorizontal,
  Eye,
  Maximize2,
  ZoomIn,
  ZoomOut,
  Upload,
} from 'lucide-react';
import type {CropRect} from '../engine/types';

interface AstroViewportProps {
  processedImageData: ImageData | null;
  originalImageData: ImageData | null;
  processedFloat: Float32Array | null;
  processedWidth: number;
  processedHeight: number;
  sourceWidth: number;
  sourceHeight: number;
  cropMode: boolean;
  crop: CropRect;
  onCropChange: (crop: CropRect) => void;
  onDropFile: (file: File) => void;
  isProcessing: boolean;
}

interface ProbeReadout {
  x: number;
  y: number;
  r: number;
  g: number;
  b: number;
  lum: number;
}

export const AstroViewport: React.FC<AstroViewportProps> = ({
  processedImageData,
  originalImageData,
  processedFloat,
  processedWidth,
  processedHeight,
  sourceWidth,
  sourceHeight,
  cropMode,
  crop,
  onCropChange,
  onDropFile,
  isProcessing,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Offscreen canvases for fast composite rendering
  const procCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const origCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [zoom, setZoom] = useState(1);
  const [fitScale, setFitScale] = useState(1);
  const [pan, setPan] = useState({x: 0, y: 0});
  const [splitEnabled, setSplitEnabled] = useState(false);
  const [splitRatio, setSplitRatio] = useState(0.5);
  const [blinkOriginal, setBlinkOriginal] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [probe, setProbe] = useState<ProbeReadout | null>(null);

  const dragStateRef = useRef<{
    mode: 'none' | 'pan' | 'split' | 'crop-move' | 'crop-br' | 'crop-tl' | 'pinch';
    startX: number;
    startY: number;
    startPanX: number;
    startPanY: number;
    startCrop: CropRect;
    pinchDist: number;
    pinchZoom: number;
  }>({
    mode: 'none',
    startX: 0,
    startY: 0,
    startPanX: 0,
    startPanY: 0,
    startCrop: crop,
    pinchDist: 0,
    pinchZoom: 1,
  });

  // Upload ImageData into offscreen canvases whenever buffers update
  useEffect(() => {
    if (!processedImageData) {
      procCanvasRef.current = null;
      return;
    }
    const c = procCanvasRef.current ?? document.createElement('canvas');
    c.width = processedImageData.width;
    c.height = processedImageData.height;
    const ctx = c.getContext('2d');
    if (ctx) ctx.putImageData(processedImageData, 0, 0);
    procCanvasRef.current = c;
  }, [processedImageData]);

  useEffect(() => {
    if (!originalImageData) {
      origCanvasRef.current = null;
      return;
    }
    const c = origCanvasRef.current ?? document.createElement('canvas');
    c.width = originalImageData.width;
    c.height = originalImageData.height;
    const ctx = c.getContext('2d');
    if (ctx) ctx.putImageData(originalImageData, 0, 0);
    origCanvasRef.current = c;
  }, [originalImageData]);

  // Compute fit scale on image/container resize
  const resetViewToFit = useCallback(() => {
    const el = containerRef.current;
    if (!el || processedWidth <= 0 || processedHeight <= 0) return;
    const rect = el.getBoundingClientRect();
    const pad = 24;
    const availW = Math.max(100, rect.width - pad * 2);
    const availH = Math.max(100, rect.height - pad * 2);
    const scale = Math.min(availW / processedWidth, availH / processedHeight);
    setFitScale(scale);
    setZoom(1);
    setPan({x: 0, y: 0});
  }, [processedWidth, processedHeight]);

  useEffect(() => {
    resetViewToFit();
  }, [processedWidth, processedHeight, resetViewToFit]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (processedWidth > 0 && processedHeight > 0) {
        const rect = el.getBoundingClientRect();
        const pad = 24;
        const availW = Math.max(100, rect.width - pad * 2);
        const availH = Math.max(100, rect.height - pad * 2);
        setFitScale(Math.min(availW / processedWidth, availH / processedHeight));
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [processedWidth, processedHeight]);

  // Spacebar hold-to-blink shortcut (Windows 11)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.code === 'Space' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault();
        setBlinkOriginal(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setBlinkOriginal(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  // Draw composite canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const rect = container.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cw = Math.max(1, Math.floor(rect.width));
    const ch = Math.max(1, Math.floor(rect.height));

    if (canvas.width !== Math.floor(cw * dpr) || canvas.height !== Math.floor(ch * dpr)) {
      canvas.width = Math.floor(cw * dpr);
      canvas.height = Math.floor(ch * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#05070B';
    ctx.fillRect(0, 0, cw, ch);

    const procC = procCanvasRef.current;
    const origC = origCanvasRef.current;
    if (!procC) {
      ctx.restore();
      return;
    }

    const totalScale = fitScale * zoom;
    const drawW = processedWidth * totalScale;
    const drawH = processedHeight * totalScale;
    const drawX = cw / 2 - drawW / 2 + pan.x;
    const drawY = ch / 2 - drawH / 2 + pan.y;

    // Subtle dark checkerboard/frame border
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 1;
    ctx.strokeRect(drawX - 0.5, drawY - 0.5, drawW + 1, drawH + 1);

    ctx.imageSmoothingEnabled = totalScale < 2.5;
    ctx.imageSmoothingQuality = 'high';

    if (blinkOriginal && origC) {
      ctx.drawImage(origC, drawX, drawY, drawW, drawH);
    } else if (splitEnabled && origC && !cropMode) {
      const splitX = Math.max(0, Math.min(cw, cw * splitRatio));
      // Left side: Original
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, splitX, ch);
      ctx.clip();
      ctx.drawImage(origC, drawX, drawY, drawW, drawH);
      ctx.restore();

      // Right side: Processed
      ctx.save();
      ctx.beginPath();
      ctx.rect(splitX, 0, cw - splitX, ch);
      ctx.clip();
      ctx.drawImage(procC, drawX, drawY, drawW, drawH);
      ctx.restore();

      // Split divider line
      ctx.strokeStyle = '#06B6D4';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(splitX, 0);
      ctx.lineTo(splitX, ch);
      ctx.stroke();

      // Split labels
      ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = 'rgba(7, 9, 14, 0.8)';
      ctx.fillRect(Math.max(8, splitX - 72), 14, 62, 22);
      ctx.fillRect(Math.min(cw - 78, splitX + 10), 14, 68, 22);
      ctx.fillStyle = '#E2E8F0';
      ctx.fillText('Original', Math.max(16, splitX - 64), 29);
      ctx.fillStyle = '#22D3EE';
      ctx.fillText('Enhanced', Math.min(cw - 70, splitX + 18), 29);
    } else {
      ctx.drawImage(procC, drawX, drawY, drawW, drawH);
    }

    // Crop overlay
    if (cropMode) {
      const rx = drawX + crop.x * drawW;
      const ry = drawY + crop.y * drawH;
      const rw = crop.w * drawW;
      const rh = crop.h * drawH;

      ctx.fillStyle = 'rgba(5, 7, 11, 0.65)';
      ctx.fillRect(drawX, drawY, drawW, Math.max(0, ry - drawY));
      ctx.fillRect(drawX, ry + rh, drawW, Math.max(0, drawY + drawH - (ry + rh)));
      ctx.fillRect(drawX, ry, Math.max(0, rx - drawX), rh);
      ctx.fillRect(rx + rw, ry, Math.max(0, drawX + drawW - (rx + rw)), rh);

      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(rx, ry, rw, rh);

      // Rule of thirds
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.35)';
      ctx.lineWidth = 1;
      for (let t = 1; t <= 2; t++) {
        ctx.beginPath();
        ctx.moveTo(rx + (rw * t) / 3, ry);
        ctx.lineTo(rx + (rw * t) / 3, ry + rh);
        ctx.moveTo(rx, ry + (rh * t) / 3);
        ctx.lineTo(rx + rw, ry + (rh * t) / 3);
        ctx.stroke();
      }

      // Corner handles
      ctx.fillStyle = '#F59E0B';
      const hs = 10;
      ctx.fillRect(rx - hs / 2, ry - hs / 2, hs, hs);
      ctx.fillRect(rx + rw - hs / 2, ry + rh - hs / 2, hs, hs);
    }

    ctx.restore();
  }, [
    processedImageData,
    originalImageData,
    fitScale,
    zoom,
    pan,
    splitEnabled,
    splitRatio,
    blinkOriginal,
    cropMode,
    crop,
    processedWidth,
    processedHeight,
  ]);

  const updateProbeFromClientPos = (clientX: number, clientY: number) => {
    const container = containerRef.current;
    if (!container || !processedFloat || processedWidth <= 0 || processedHeight <= 0) return;
    const rect = container.getBoundingClientRect();
    const lx = clientX - rect.left;
    const ly = clientY - rect.top;

    const totalScale = fitScale * zoom;
    const drawW = processedWidth * totalScale;
    const drawH = processedHeight * totalScale;
    const drawX = rect.width / 2 - drawW / 2 + pan.x;
    const drawY = rect.height / 2 - drawH / 2 + pan.y;

    const px = Math.floor((lx - drawX) / totalScale);
    const py = Math.floor((ly - drawY) / totalScale);

    if (px >= 0 && px < processedWidth && py >= 0 && py < processedHeight) {
      const idx = (py * processedWidth + px) * 4;
      const r = processedFloat[idx] ?? 0;
      const g = processedFloat[idx + 1] ?? 0;
      const b = processedFloat[idx + 2] ?? 0;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      setProbe({x: px, y: py, r, g, b, lum});
    } else {
      setProbe(null);
    }
  };

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    setZoom((z) => Math.min(16, Math.max(0.25, z * factor)));
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    const container = containerRef.current;
    if (!container) return;
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    const rect = container.getBoundingClientRect();
    const lx = e.clientX - rect.left;
    const ly = e.clientY - rect.top;

    if (splitEnabled && !cropMode) {
      const splitX = rect.width * splitRatio;
      if (Math.abs(lx - splitX) < 22) {
        dragStateRef.current = {
          ...dragStateRef.current,
          mode: 'split',
          startX: e.clientX,
          startY: e.clientY,
        };
        return;
      }
    }

    if (cropMode && processedWidth > 0) {
      const totalScale = fitScale * zoom;
      const drawW = processedWidth * totalScale;
      const drawH = processedHeight * totalScale;
      const drawX = rect.width / 2 - drawW / 2 + pan.x;
      const drawY = rect.height / 2 - drawH / 2 + pan.y;
      const rx = drawX + crop.x * drawW;
      const ry = drawY + crop.y * drawH;
      const rw = crop.w * drawW;
      const rh = crop.h * drawH;

      if (Math.hypot(lx - (rx + rw), ly - (ry + rh)) < 24) {
        dragStateRef.current = {
          ...dragStateRef.current,
          mode: 'crop-br',
          startX: e.clientX,
          startY: e.clientY,
          startCrop: {...crop},
        };
        return;
      }
      if (Math.hypot(lx - rx, ly - ry) < 24) {
        dragStateRef.current = {
          ...dragStateRef.current,
          mode: 'crop-tl',
          startX: e.clientX,
          startY: e.clientY,
          startCrop: {...crop},
        };
        return;
      }
      if (lx >= rx && lx <= rx + rw && ly >= ry && ly <= ry + rh) {
        dragStateRef.current = {
          ...dragStateRef.current,
          mode: 'crop-move',
          startX: e.clientX,
          startY: e.clientY,
          startCrop: {...crop},
        };
        return;
      }
    }

    dragStateRef.current = {
      ...dragStateRef.current,
      mode: 'pan',
      startX: e.clientX,
      startY: e.clientY,
      startPanX: pan.x,
      startPanY: pan.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    updateProbeFromClientPos(e.clientX, e.clientY);
    const st = dragStateRef.current;
    if (st.mode === 'none') return;

    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();

    if (st.mode === 'split') {
      const ratio = (e.clientX - rect.left) / rect.width;
      setSplitRatio(Math.min(0.95, Math.max(0.05, ratio)));
      return;
    }

    if (st.mode === 'pan') {
      setPan({
        x: st.startPanX + (e.clientX - st.startX),
        y: st.startPanY + (e.clientY - st.startY),
      });
      return;
    }

    const totalScale = fitScale * zoom;
    const drawW = Math.max(1, processedWidth * totalScale);
    const drawH = Math.max(1, processedHeight * totalScale);
    const dxNorm = (e.clientX - st.startX) / drawW;
    const dyNorm = (e.clientY - st.startY) / drawH;

    if (st.mode === 'crop-move') {
      const nx = Math.min(1 - st.startCrop.w, Math.max(0, st.startCrop.x + dxNorm));
      const ny = Math.min(1 - st.startCrop.h, Math.max(0, st.startCrop.y + dyNorm));
      onCropChange({...st.startCrop, x: nx, y: ny});
    } else if (st.mode === 'crop-br') {
      const nw = Math.min(1 - st.startCrop.x, Math.max(0.1, st.startCrop.w + dxNorm));
      const nh = Math.min(1 - st.startCrop.y, Math.max(0.1, st.startCrop.h + dyNorm));
      onCropChange({...st.startCrop, w: nw, h: nh});
    } else if (st.mode === 'crop-tl') {
      const maxDx = st.startCrop.w - 0.1;
      const maxDy = st.startCrop.h - 0.1;
      const clampedDx = Math.min(maxDx, Math.max(-st.startCrop.x, dxNorm));
      const clampedDy = Math.min(maxDy, Math.max(-st.startCrop.y, dyNorm));
      onCropChange({
        x: st.startCrop.x + clampedDx,
        y: st.startCrop.y + clampedDy,
        w: st.startCrop.w - clampedDx,
        h: st.startCrop.h - clampedDy,
      });
    }
  };

  const handlePointerUp = () => {
    dragStateRef.current.mode = 'none';
  };

  // Android 17 multi-touch pinch-to-zoom support
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      dragStateRef.current.mode = 'pinch';
      dragStateRef.current.pinchDist = Math.hypot(dx, dy);
      dragStateRef.current.pinchZoom = zoom;
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && dragStateRef.current.mode === 'pinch') {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      if (dragStateRef.current.pinchDist > 10) {
        const nextZoom = dragStateRef.current.pinchZoom * (dist / dragStateRef.current.pinchDist);
        setZoom(Math.min(16, Math.max(0.25, nextZoom)));
      }
    }
  };

  const displayZoomPct = Math.round(fitScale * zoom * 100);

  return (
    <div
      ref={containerRef}
      onWheel={handleWheel}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFile(true);
      }}
      onDragLeave={() => setIsDraggingFile(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        const f = e.dataTransfer.files?.[0];
        if (f) onDropFile(f);
      }}
      className="relative flex-1 overflow-hidden bg-[#05070B] select-none touch-none"
    >
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => {
          handlePointerUp();
          setProbe(null);
        }}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        className={`h-full w-full ${cropMode ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'}`}
      />

      {/* Crop aspect preset strip when Crop Mode active */}
      {cropMode && (
        <div className="absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-1 rounded-lg border border-amber-500/40 bg-[#0B0F17]/95 p-1">
          {[
            {label: 'Full', apply: () => onCropChange({x: 0, y: 0, w: 1, h: 1})},
            {
              label: '1:1',
              apply: () => {
                const aspect = sourceWidth / Math.max(1, sourceHeight);
                const w = aspect >= 1 ? 1 / aspect : 1;
                const h = aspect >= 1 ? 1 : aspect;
                onCropChange({x: (1 - w) / 2, y: (1 - h) / 2, w, h});
              },
            },
            {
              label: '4:3',
              apply: () => {
                const target = 4 / 3;
                const aspect = sourceWidth / Math.max(1, sourceHeight);
                const w = aspect > target ? target / aspect : 1;
                const h = aspect > target ? 1 : aspect / target;
                onCropChange({x: (1 - w) / 2, y: (1 - h) / 2, w, h});
              },
            },
            {
              label: '16:9',
              apply: () => {
                const target = 16 / 9;
                const aspect = sourceWidth / Math.max(1, sourceHeight);
                const w = aspect > target ? target / aspect : 1;
                const h = aspect > target ? 1 : aspect / target;
                onCropChange({x: (1 - w) / 2, y: (1 - h) / 2, w, h});
              },
            },
          ].map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={item.apply}
              className="min-h-[34px] rounded px-2.5 text-xs font-medium text-amber-200 hover:bg-amber-500/20"
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      {/* Pixel Probe Readout (Bottom-Left) */}
      {probe && (
        <div className="pointer-events-none absolute bottom-3 left-3 z-10 hidden rounded-md border border-slate-800/90 bg-[#0B0F17]/90 px-2.5 py-1.5 text-[11px] font-mono text-slate-300 sm:block">
          <span>
            X:{probe.x} Y:{probe.y}
          </span>
          <span className="mx-2 text-slate-600">|</span>
          <span className="text-rose-300">R {(probe.r * 100).toFixed(1)}</span>{' '}
          <span className="text-emerald-300">G {(probe.g * 100).toFixed(1)}</span>{' '}
          <span className="text-sky-300">B {(probe.b * 100).toFixed(1)}</span>
          <span className="mx-2 text-slate-600">|</span>
          <span>L {(probe.lum * 100).toFixed(1)}%</span>
        </div>
      )}

      {/* Viewport Control HUD (Bottom-Center / Right) */}
      <div className="absolute bottom-3 right-3 z-20 flex items-center gap-1 rounded-lg border border-slate-800 bg-[#0B0F17]/95 p-1">
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(0.25, z / 1.25))}
          aria-label="Zoom out"
          className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-md text-slate-300 hover:bg-slate-800 hover:text-white"
        >
          <ZoomOut className="h-4 w-4" />
        </button>
        <span className="min-w-[46px] text-center font-mono text-xs text-slate-300">{displayZoomPct}%</span>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(16, z * 1.25))}
          aria-label="Zoom in"
          className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-md text-slate-300 hover:bg-slate-800 hover:text-white"
        >
          <ZoomIn className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={resetViewToFit}
          aria-label="Fit image to viewport"
          title="Fit to Screen"
          className="flex min-h-[38px] items-center gap-1 rounded-md px-2 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
        >
          <Maximize2 className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Fit</span>
        </button>

        <div className="mx-0.5 h-5 w-px bg-slate-800" />

        <button
          type="button"
          onClick={() => setSplitEnabled((s) => !s)}
          aria-label="Toggle before and after split view"
          title="Before / After Split"
          className={`flex min-h-[38px] items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
            splitEnabled ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
          }`}
        >
          <SplitSquareHorizontal className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Split</span>
        </button>

        <button
          type="button"
          onPointerDown={() => setBlinkOriginal(true)}
          onPointerUp={() => setBlinkOriginal(false)}
          onPointerLeave={() => setBlinkOriginal(false)}
          aria-label="Hold to view original"
          title="Hold to blink original (Space)"
          className={`flex min-h-[38px] items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
            blinkOriginal ? 'bg-amber-500 text-slate-950' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
          }`}
        >
          <Eye className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Original</span>
        </button>
      </div>

      {/* Processing indicator when rendering heavy steps */}
      {isProcessing && (
        <div className="pointer-events-none absolute left-3 top-3 z-20 rounded-md border border-slate-800 bg-[#0B0F17]/90 px-3 py-1.5 text-xs font-mono text-cyan-300">
          Processing pipeline...
        </div>
      )}

      {/* Drag & Drop Overlay (Windows 11) */}
      {isDraggingFile && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center border-2 border-dashed border-cyan-400 bg-[#07090E]/90 p-6 text-center">
          <Upload className="mb-3 h-10 w-10 text-cyan-400" />
          <p className="text-base font-semibold text-slate-100">Drop FITS, TIFF, JPEG, or PNG Frame</p>
          <p className="mt-1 text-xs text-slate-400">Release to decode into the 32-bit float darkroom</p>
        </div>
      )}
    </div>
  );
};
