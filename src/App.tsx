import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Sliders,
  Palette,
  Sparkles,
  Maximize,
  Undo2,
  Redo2,
  ChevronDown,
  ChevronUp,
  FolderOpen,
} from 'lucide-react';
import {AstroViewport} from './components/AstroViewport';
import {ControlPanel, type ToolTabId} from './components/ControlPanel';
import {ExportModal} from './components/ExportModal';
import {FitsHeaderModal} from './components/FitsHeaderModal';
import {HistogramPanel} from './components/HistogramPanel';
import {PWAInstallButton} from './components/PWAInstallButton';
import {SAMPLE_FRAMES, SamplesModal, type SampleFrameOption} from './components/SamplesModal';
import {applyGeometry, downsampleForPreview, floatToImageData, processAstroImage} from './engine/astroPipeline';
import {debayerRGGBBuffer} from './engine/fitsCodec';
import {decodeAstroBuffer, decodeAstroFile, decodeImageFromUrl} from './engine/imageIO';
import {generateLinearNebulaFits} from './engine/sampleFitsGenerator';
import {computeStatsAndHistogram, solveAutoSTF} from './engine/stats';
import {DEFAULT_EDIT_PARAMS, type AstroEditParams, type DecodedAstroImage} from './engine/types';
import {useOnlineStatus} from './hooks/usePWAInstall';

const MAX_PREVIEW_DIM = 1150;

export default function App() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isOnline = useOnlineStatus();

  const [sourceImage, setSourceImage] = useState<DecodedAstroImage | null>(null);
  const [params, setParams] = useState<AstroEditParams>(DEFAULT_EDIT_PARAMS);
  const [history, setHistory] = useState<AstroEditParams[]>([]);
  const [redoStack, setRedoStack] = useState<AstroEditParams[]>([]);

  const [activeTab, setActiveTab] = useState<ToolTabId>('stretch');
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [cropMode, setCropMode] = useState(false);

  const [samplesOpen, setSamplesOpen] = useState(false);
  const [fitsModalOpen, setFitsModalOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Commit parameter change with bounded undo history
  const updateParams = useCallback((updater: (prev: AstroEditParams) => AstroEditParams) => {
    setParams((prev) => {
      const next = updater(prev);
      setHistory((h) => [...h.slice(-29), prev]);
      setRedoStack([]);
      return next;
    });
  }, []);

  const handleUndo = useCallback(() => {
    setHistory((h) => {
      if (h.length === 0) return h;
      const previous = h[h.length - 1];
      setParams((curr) => {
        setRedoStack((r) => [...r, curr]);
        return previous;
      });
      return h.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((r) => {
      if (r.length === 0) return r;
      const next = r[r.length - 1];
      setParams((curr) => {
        setHistory((h) => [...h, curr]);
        return next;
      });
      return r.slice(0, -1);
    });
  }, []);

  // Re-debayer monochrome FITS in-place when toggle changes
  const activeSourceData = useMemo(() => {
    if (!sourceImage) return null;
    if (sourceImage.rawMono) {
      if (params.debayerRGGB) {
        return debayerRGGBBuffer(sourceImage.rawMono, sourceImage.width, sourceImage.height);
      }
      return sourceImage.data;
    }
    return sourceImage.data;
  }, [sourceImage, params.debayerRGGB]);

  // Cached downsampled preview source so interactive slider adjustments stay instant
  const previewSource = useMemo(() => {
    if (!activeSourceData || !sourceImage) return null;
    return downsampleForPreview(activeSourceData, sourceImage.width, sourceImage.height, MAX_PREVIEW_DIM);
  }, [activeSourceData, sourceImage]);

  const effectivePreviewParams = useMemo(
    () => (cropMode ? {...params, crop: {x: 0, y: 0, w: 1, h: 1}} : params),
    [params, cropMode]
  );

  // Original ImageData aligned to active geometry for Split View & Blink
  const originalPreviewImageData = useMemo(() => {
    if (!previewSource) return null;
    const geom = applyGeometry(previewSource.data, previewSource.width, previewSource.height, effectivePreviewParams);
    return floatToImageData(geom.data, geom.width, geom.height);
  }, [previewSource, effectivePreviewParams]);

  // Processed preview output + live histogram stats
  const processedResult = useMemo(() => {
    if (!previewSource) return null;
    const previewInputCap =
      effectivePreviewParams.upscaleFactor > 1
        ? Math.max(280, Math.round(1400 / effectivePreviewParams.upscaleFactor))
        : undefined;
    const processed = processAstroImage(
      previewSource.data,
      previewSource.width,
      previewSource.height,
      effectivePreviewParams,
      {
        skipUpscale: effectivePreviewParams.upscaleFactor === 1,
        maxPreviewDim: previewInputCap,
      }
    );
    const imageData = floatToImageData(processed.data, processed.width, processed.height);
    const stats = computeStatsAndHistogram(processed.data, processed.width, processed.height);
    return {
      floatData: processed.data,
      width: processed.width,
      height: processed.height,
      imageData,
      stats,
    };
  }, [previewSource, effectivePreviewParams]);

  const applyLoadedImage = useCallback((decoded: DecodedAstroImage, autoStretchIfLinear = true) => {
    setSourceImage(decoded);
    setHistory([]);
    setRedoStack([]);
    setCropMode(false);
    setErrorBanner(null);

    if (autoStretchIfLinear && decoded.isLinear) {
      const stf = solveAutoSTF(decoded.stats);
      setParams({
        ...DEFAULT_EDIT_PARAMS,
        blackPoint: stf.blackPoint,
        midtones: stf.midtones,
        whitePoint: stf.whitePoint,
        bgRemoval: 0.45,
        bgNeutralize: true,
        arcsinhStrength: 4,
      });
    } else {
      setParams(DEFAULT_EDIT_PARAMS);
    }
  }, []);

  const loadSample = useCallback(
    async (sample: SampleFrameOption) => {
      setIsLoadingFile(true);
      setErrorBanner(null);
      try {
        if (sample.type === 'fits-nebula') {
          const buf = generateLinearNebulaFits(480, 360);
          const decoded = await decodeAstroBuffer(buf, sample.fileName);
          applyLoadedImage(decoded, true);
        } else if (sample.url) {
          const decoded = await decodeImageFromUrl(sample.url, sample.fileName);
          applyLoadedImage(decoded, false);
        }
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Unable to load sample frame.');
      } finally {
        setIsLoadingFile(false);
      }
    },
    [applyLoadedImage]
  );

  // Load default Orion Nebula frame on initial boot
  useEffect(() => {
    loadSample(SAMPLE_FRAMES[0]);
  }, [loadSample]);

  const handleOpenFile = useCallback(
    async (file: File) => {
      setIsLoadingFile(true);
      setErrorBanner(null);
      try {
        const decoded = await decodeAstroFile(file, false);
        applyLoadedImage(decoded, true);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : `Failed to decode "${file.name}".`);
      } finally {
        setIsLoadingFile(false);
      }
    },
    [applyLoadedImage]
  );

  // Windows 11 Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      if (e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey)) {
        e.preventDefault();
        handleRedo();
      } else if (e.key.toLowerCase() === 'o') {
        e.preventDefault();
        fileInputRef.current?.click();
      } else if (e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (sourceImage) setExportOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo, sourceImage]);

  const handleAutoSTF = () => {
    if (!sourceImage) return;
    const stf = solveAutoSTF(sourceImage.stats);
    updateParams((p) => ({
      ...p,
      blackPoint: stf.blackPoint,
      midtones: stf.midtones,
      whitePoint: stf.whitePoint,
    }));
  };

  const handleApplyPreset = (presetId: string) => {
    const base = {...DEFAULT_EDIT_PARAMS};
    if (sourceImage?.isLinear) {
      const stf = solveAutoSTF(sourceImage.stats);
      base.blackPoint = stf.blackPoint;
      base.midtones = stf.midtones;
      base.whitePoint = stf.whitePoint;
    }

    if (presetId === 'nebula') {
      updateParams((p) => ({
        ...base,
        crop: p.crop,
        rotation: p.rotation,
        flipH: p.flipH,
        flipV: p.flipV,
        upscaleFactor: p.upscaleFactor,
        upscaleMethod: p.upscaleMethod,
        arcsinhStrength: 10,
        bgRemoval: 0.55,
        bgNeutralize: true,
        scnrGreen: 0.35,
        vibrance: 24,
        waveletFine: 0.45,
        waveletMedium: 0.55,
        localContrast: 0.28,
        chromaDenoise: 0.3,
      }));
    } else if (presetId === 'galaxy') {
      updateParams((p) => ({
        ...base,
        crop: p.crop,
        rotation: p.rotation,
        flipH: p.flipH,
        flipV: p.flipV,
        upscaleFactor: p.upscaleFactor,
        upscaleMethod: p.upscaleMethod,
        midtones: sourceImage?.isLinear ? base.midtones : 0.44,
        arcsinhStrength: 6,
        bgRemoval: 0.5,
        bgNeutralize: true,
        localContrast: 0.48,
        waveletFine: 0.55,
        waveletMedium: 0.45,
        starReduction: 0.3,
        vibrance: 18,
      }));
    } else if (presetId === 'lunar') {
      updateParams((p) => ({
        ...base,
        crop: p.crop,
        rotation: p.rotation,
        flipH: p.flipH,
        flipV: p.flipV,
        upscaleFactor: p.upscaleFactor,
        upscaleMethod: 'astro-detail',
        blackPoint: 0.02,
        midtones: 0.47,
        waveletFine: 0.95,
        waveletMedium: 0.65,
        sharpen: 0.75,
        localContrast: 0.35,
        lumaDenoise: 0.15,
      }));
    } else if (presetId === 'sho') {
      updateParams((p) => ({
        ...base,
        crop: p.crop,
        rotation: p.rotation,
        flipH: p.flipH,
        flipV: p.flipV,
        upscaleFactor: p.upscaleFactor,
        upscaleMethod: p.upscaleMethod,
        arcsinhStrength: 12,
        scnrGreen: 0.65,
        temperature: 12,
        vibrance: 32,
        saturation: 18,
        waveletMedium: 0.6,
        localContrast: 0.32,
      }));
    }
  };

  const handleResetAll = () => {
    updateParams(() => DEFAULT_EDIT_PARAMS);
  };

  return (
    <div className="flex h-dvh w-screen flex-col overflow-hidden bg-[#07090E] text-slate-100">
      <input
        ref={fileInputRef}
        type="file"
        accept=".fits,.fit,.fts,.tif,.tiff,.png,.jpg,.jpeg,image/png,image/jpeg,image/tiff"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleOpenFile(f);
          e.target.value = '';
        }}
      />

      {/* Top Bar Contract: Zone 1 (Wordmark) - Zone 2 (Concise links) - Zone 3 (1 Primary CTA) */}
      <header className="flex h-13 shrink-0 items-center justify-between gap-8 border-b border-slate-800 bg-[#0B0F17] px-4 lg:px-5">
        {/* Zone 1: Single text element wordmark */}
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
          }}
          className="text-base font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0"
        >
          D3RX Astro Enhance
        </a>

        {/* Zone 2: Clean single-line text navigation actions */}
        <nav className="hidden items-center gap-6 md:flex">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="text-sm font-medium text-slate-300 hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Open File
          </button>
          <button
            type="button"
            onClick={() => setSamplesOpen(true)}
            className="text-sm font-medium text-slate-300 hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Sample Frames
          </button>
          <button
            type="button"
            disabled={!sourceImage?.fitsHeaders}
            onClick={() => setFitsModalOpen(true)}
            className="text-sm font-medium text-slate-300 hover:text-white hover:underline underline-offset-4 transition-colors disabled:opacity-40 disabled:no-underline whitespace-nowrap shrink-0"
          >
            FITS Header
          </button>
          <PWAInstallButton />
        </nav>

        {/* Zone 3: Single primary action */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            aria-label="Open image file"
            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 md:hidden"
          >
            <FolderOpen className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={!sourceImage}
            onClick={() => setExportOpen(true)}
            className="min-h-[38px] rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
          >
            Export Image
          </button>
        </div>
      </header>

      {/* Error / Offline Notification Banner */}
      {(errorBanner || !isOnline) && (
        <div className="flex items-center justify-between border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">
          <span>{errorBanner ?? 'Offline mode active — local image decoding and processing remain available.'}</span>
          {errorBanner && (
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              className="ml-4 font-semibold text-amber-300 hover:underline"
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      {/* Main Split Console */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Desktop Left Control & Telemetry Column (Windows 11) */}
        <aside className="hidden w-[350px] shrink-0 flex-col border-r border-slate-800 bg-[#0B0F17] lg:flex">
          <HistogramPanel
            stats={processedResult?.stats ?? sourceImage?.stats ?? null}
            blackPoint={params.blackPoint}
            midtones={params.midtones}
            whitePoint={params.whitePoint}
          />
          <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2">
            <span className="text-xs font-medium text-slate-400">Adjustments</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={history.length === 0}
                onClick={handleUndo}
                title="Undo (Ctrl+Z)"
                aria-label="Undo"
                className="flex h-8 w-8 items-center justify-center rounded text-slate-300 hover:bg-slate-800 disabled:opacity-35"
              >
                <Undo2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={redoStack.length === 0}
                onClick={handleRedo}
                title="Redo (Ctrl+Y)"
                aria-label="Redo"
                className="flex h-8 w-8 items-center justify-center rounded text-slate-300 hover:bg-slate-800 disabled:opacity-35"
              >
                <Redo2 className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div className="min-h-0 flex-1">
            <ControlPanel
              activeTab={activeTab}
              onTabChange={setActiveTab}
              params={params}
              onChange={updateParams}
              onAutoSTF={handleAutoSTF}
              onApplyPreset={handleApplyPreset}
              onResetAll={handleResetAll}
              cropMode={cropMode}
              onToggleCropMode={() => setCropMode((c) => !c)}
              hasRawMono={Boolean(sourceImage?.rawMono)}
              imageWidth={sourceImage?.width ?? 1}
              imageHeight={sourceImage?.height ?? 1}
            />
          </div>
        </aside>

        {/* Central Viewport Stage */}
        <main className="flex min-h-0 flex-1 flex-col">
          {/* Unboxed Frame Metadata Bar */}
          <div className="flex h-9 shrink-0 items-center justify-between border-b border-slate-800/80 bg-[#080B11] px-4 text-xs">
            {sourceImage ? (
              <div className="flex min-w-0 items-center gap-2 text-slate-400">
                <span className="truncate font-medium text-slate-200">{sourceImage.fileName}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono whitespace-nowrap">
                  {sourceImage.width} × {sourceImage.height} px
                </span>
                <span aria-hidden="true" className="hidden sm:inline">
                  ·
                </span>
                <span className="hidden font-mono whitespace-nowrap sm:inline">
                  {sourceImage.bitDepth}-bit {sourceImage.format}
                </span>
                {params.upscaleFactor > 1 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-cyan-300 whitespace-nowrap">
                      {params.upscaleFactor}x Output
                    </span>
                  </>
                )}
              </div>
            ) : (
              <span className="text-slate-500">No active astro frame</span>
            )}

            <div className="flex items-center gap-3 shrink-0 md:hidden">
              <button
                type="button"
                onClick={() => setSamplesOpen(true)}
                className="text-xs font-medium text-cyan-300 hover:underline whitespace-nowrap"
              >
                Samples
              </button>
              {sourceImage?.fitsHeaders && (
                <button
                  type="button"
                  onClick={() => setFitsModalOpen(true)}
                  className="text-xs font-medium text-slate-300 hover:underline whitespace-nowrap"
                >
                  FITS
                </button>
              )}
            </div>
          </div>

          <AstroViewport
            processedImageData={processedResult?.imageData ?? null}
            originalImageData={originalPreviewImageData}
            processedFloat={processedResult?.floatData ?? null}
            processedWidth={processedResult?.width ?? 0}
            processedHeight={processedResult?.height ?? 0}
            sourceWidth={sourceImage?.width ?? 1}
            sourceHeight={sourceImage?.height ?? 1}
            cropMode={cropMode}
            crop={params.crop}
            onCropChange={(c) => updateParams((p) => ({...p, crop: c}))}
            onDropFile={handleOpenFile}
            isProcessing={isLoadingFile}
          />
        </main>
      </div>

      {/* Android 17 Mobile Collapsible Tool Sheet */}
      {mobileDrawerOpen && (
        <div className="flex max-h-[44vh] flex-col border-t border-slate-800 bg-[#0B0F17] lg:hidden">
          <div className="flex items-center justify-between border-b border-slate-800 px-4 py-1.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={history.length === 0}
                onClick={handleUndo}
                aria-label="Undo"
                className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded text-slate-300 disabled:opacity-35"
              >
                <Undo2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={redoStack.length === 0}
                onClick={handleRedo}
                aria-label="Redo"
                className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded text-slate-300 disabled:opacity-35"
              >
                <Redo2 className="h-4 w-4" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(false)}
              className="flex min-h-[38px] items-center gap-1 px-2 text-xs font-medium text-slate-300"
            >
              <span>Collapse</span>
              <ChevronDown className="h-4 w-4" />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <ControlPanel
              activeTab={activeTab}
              onTabChange={setActiveTab}
              params={params}
              onChange={updateParams}
              onAutoSTF={handleAutoSTF}
              onApplyPreset={handleApplyPreset}
              onResetAll={handleResetAll}
              cropMode={cropMode}
              onToggleCropMode={() => setCropMode((c) => !c)}
              hasRawMono={Boolean(sourceImage?.rawMono)}
              imageWidth={sourceImage?.width ?? 1}
              imageHeight={sourceImage?.height ?? 1}
              hideTabs
            />
          </div>
        </div>
      )}

      {/* Android 17 Bottom Thumb Navigation Bar */}
      <nav
        aria-label="Mobile astro tools"
        className="grid h-14 shrink-0 grid-cols-4 border-t border-slate-800 bg-[#0B0F17] lg:hidden"
      >
        {(
          [
            {id: 'stretch', label: 'Stretch', Icon: Sliders},
            {id: 'color', label: 'Color', Icon: Palette},
            {id: 'detail', label: 'Detail', Icon: Sparkles},
            {id: 'scale', label: 'Scale', Icon: Maximize},
          ] as const
        ).map(({id, label, Icon}) => {
          const isActive = activeTab === id && mobileDrawerOpen;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                if (activeTab === id && mobileDrawerOpen) {
                  setMobileDrawerOpen(false);
                } else {
                  setActiveTab(id);
                  setMobileDrawerOpen(true);
                }
              }}
              className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                isActive ? 'text-cyan-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <div className="flex items-center gap-1">
                <Icon className="h-4 w-4" />
                {activeTab === id && !mobileDrawerOpen && <ChevronUp className="h-3 w-3 text-slate-500" />}
              </div>
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      {/* Modals */}
      <SamplesModal isOpen={samplesOpen} onClose={() => setSamplesOpen(false)} onSelectSample={loadSample} />
      <FitsHeaderModal
        isOpen={fitsModalOpen}
        onClose={() => setFitsModalOpen(false)}
        fileName={sourceImage?.fileName ?? ''}
        headers={sourceImage?.fitsHeaders ?? []}
      />
      <ExportModal
        isOpen={exportOpen}
        onClose={() => setExportOpen(false)}
        image={
          sourceImage && activeSourceData
            ? {
                ...sourceImage,
                data: activeSourceData,
              }
            : null
        }
        params={params}
      />
    </div>
  );
}
