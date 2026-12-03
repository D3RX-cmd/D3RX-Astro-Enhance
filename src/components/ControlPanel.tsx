import React from 'react';
import {
  RotateCcw,
  RotateCw,
  FlipHorizontal,
  FlipVertical,
  Sparkles,
  Crop as CropIcon,
  Wand2,
} from 'lucide-react';
import type {AstroEditParams, UpscaleFactor, UpscaleMethod} from '../engine/types';
import {DEFAULT_EDIT_PARAMS} from '../engine/types';

export type ToolTabId = 'stretch' | 'color' | 'detail' | 'scale';

interface ControlPanelProps {
  activeTab: ToolTabId;
  onTabChange: (tab: ToolTabId) => void;
  params: AstroEditParams;
  onChange: (updater: (prev: AstroEditParams) => AstroEditParams, label?: string) => void;
  onAutoSTF: () => void;
  onApplyPreset: (presetId: string) => void;
  onResetAll: () => void;
  cropMode: boolean;
  onToggleCropMode: () => void;
  hasRawMono: boolean;
  imageWidth: number;
  imageHeight: number;
  hideTabs?: boolean;
}

interface SliderRowProps {
  label: string;
  value: number;
  defaultValue: number;
  min: number;
  max: number;
  step: number;
  formatValue?: (v: number) => string;
  onChange: (val: number) => void;
}

const SliderRow: React.FC<SliderRowProps> = ({
  label,
  value,
  defaultValue,
  min,
  max,
  step,
  formatValue,
  onChange,
}) => {
  const display = formatValue ? formatValue(value) : value.toFixed(2);
  const isModified = Math.abs(value - defaultValue) > step * 0.5;

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <button
          type="button"
          onDoubleClick={() => onChange(defaultValue)}
          title="Double-click to reset parameter"
          className="text-left font-medium text-slate-300 hover:text-cyan-300 transition-colors"
        >
          {label}
        </button>
        <div className="flex items-center gap-2">
          <span className={`font-mono text-[11px] ${isModified ? 'text-cyan-300' : 'text-slate-400'}`}>
            {display}
          </span>
          {isModified && (
            <button
              type="button"
              onClick={() => onChange(defaultValue)}
              aria-label={`Reset ${label}`}
              className="text-[10px] text-slate-500 hover:text-slate-200 px-1"
            >
              Reset
            </button>
          )}
        </div>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="astro-slider"
        aria-label={label}
      />
    </div>
  );
};

export const ControlPanel: React.FC<ControlPanelProps> = ({
  activeTab,
  onTabChange,
  params,
  onChange,
  onAutoSTF,
  onApplyPreset,
  onResetAll,
  cropMode,
  onToggleCropMode,
  hasRawMono,
  imageWidth,
  imageHeight,
  hideTabs = false,
}) => {
  const setField = <K extends keyof AstroEditParams>(key: K, value: AstroEditParams[K]) => {
    onChange((prev) => ({...prev, [key]: value}));
  };

  const outW = Math.round(
    (params.rotation === 90 || params.rotation === 270
      ? imageHeight * params.crop.h
      : imageWidth * params.crop.w) * params.upscaleFactor
  );
  const outH = Math.round(
    (params.rotation === 90 || params.rotation === 270
      ? imageWidth * params.crop.w
      : imageHeight * params.crop.h) * params.upscaleFactor
  );

  return (
    <div className="flex h-full flex-col bg-[#0B0F17]">
      {!hideTabs && (
        <div className="grid grid-cols-4 gap-1 border-b border-slate-800 bg-[#07090E] p-1.5">
          {(
            [
              {id: 'stretch', label: 'Stretch'},
              {id: 'color', label: 'Color'},
              {id: 'detail', label: 'Detail'},
              {id: 'scale', label: 'Scale'},
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onTabChange(tab.id)}
              className={`min-h-[38px] rounded-md px-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === tab.id
                  ? 'bg-slate-800 text-cyan-300'
                  : 'text-slate-400 hover:bg-slate-900 hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      <div className="flex-1 space-y-5 overflow-y-auto p-4">
        {/* Quick Presets */}
        <div>
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-300">Quick Calibration Presets</span>
            <button
              type="button"
              onClick={onResetAll}
              className="text-[11px] font-medium text-slate-400 hover:text-slate-200"
            >
              Reset All
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {[
              {id: 'nebula', label: 'Deep-Sky Nebula'},
              {id: 'galaxy', label: 'Galaxy HDR'},
              {id: 'lunar', label: 'Lunar & Planetary'},
              {id: 'sho', label: 'SHO Narrowband'},
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onApplyPreset(p.id)}
                className="min-h-[40px] rounded-md border border-slate-800 bg-[#07090E] px-2.5 text-left text-xs font-medium text-slate-300 hover:border-cyan-500/60 hover:text-cyan-200 transition-colors whitespace-nowrap truncate"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="h-px bg-slate-800/80" />

        {activeTab === 'stretch' && (
          <div className="space-y-4">
            <button
              type="button"
              onClick={onAutoSTF}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-cyan-500/40 bg-cyan-500/12 px-4 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/20 transition-colors"
            >
              <Wand2 className="h-4 w-4" />
              Auto-Stretch Linear Frame (MAD STF)
            </button>

            <SliderRow
              label="Black Point (Shadows)"
              value={params.blackPoint}
              defaultValue={DEFAULT_EDIT_PARAMS.blackPoint}
              min={0}
              max={0.45}
              step={0.002}
              formatValue={(v) => `${(v * 100).toFixed(1)}%`}
              onChange={(v) => setField('blackPoint', v)}
            />
            <SliderRow
              label="Midtones Transfer (MTF)"
              value={params.midtones}
              defaultValue={DEFAULT_EDIT_PARAMS.midtones}
              min={0.03}
              max={0.92}
              step={0.005}
              formatValue={(v) => v.toFixed(3)}
              onChange={(v) => setField('midtones', v)}
            />
            <SliderRow
              label="White Point (Highlights)"
              value={params.whitePoint}
              defaultValue={DEFAULT_EDIT_PARAMS.whitePoint}
              min={0.55}
              max={1.0}
              step={0.005}
              formatValue={(v) => `${(v * 100).toFixed(1)}%`}
              onChange={(v) => setField('whitePoint', v)}
            />
            <SliderRow
              label="Arcsinh Color Stretch"
              value={params.arcsinhStrength}
              defaultValue={DEFAULT_EDIT_PARAMS.arcsinhStrength}
              min={0}
              max={60}
              step={0.5}
              formatValue={(v) => (v === 0 ? 'Off' : `${v.toFixed(1)}x`)}
              onChange={(v) => setField('arcsinhStrength', v)}
            />
            <SliderRow
              label="Exposure Gain (EV)"
              value={params.exposure}
              defaultValue={DEFAULT_EDIT_PARAMS.exposure}
              min={-2}
              max={2}
              step={0.05}
              formatValue={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(2)} EV`}
              onChange={(v) => setField('exposure', v)}
            />
          </div>
        )}

        {activeTab === 'color' && (
          <div className="space-y-4">
            {hasRawMono && (
              <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-[#07090E] px-3 py-2.5">
                <div>
                  <div className="text-xs font-medium text-slate-200">Debayer RGGB Matrix</div>
                  <div className="text-[11px] text-slate-400">Convert raw OSC sensor frame to RGB</div>
                </div>
                <button
                  type="button"
                  onClick={() => setField('debayerRGGB', !params.debayerRGGB)}
                  className={`min-h-[36px] rounded-md px-3 text-xs font-semibold transition-colors ${
                    params.debayerRGGB
                      ? 'bg-cyan-500 text-slate-950'
                      : 'border border-slate-700 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  {params.debayerRGGB ? 'On' : 'Off'}
                </button>
              </div>
            )}

            <SliderRow
              label="Background Gradient Extraction"
              value={params.bgRemoval}
              defaultValue={DEFAULT_EDIT_PARAMS.bgRemoval}
              min={0}
              max={1}
              step={0.02}
              formatValue={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => setField('bgRemoval', v)}
            />

            <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-[#07090E] px-3 py-2.5">
              <div>
                <div className="text-xs font-medium text-slate-200">Background Neutralization</div>
                <div className="text-[11px] text-slate-400">Align R/G/B sky floor medians</div>
              </div>
              <button
                type="button"
                onClick={() => setField('bgNeutralize', !params.bgNeutralize)}
                className={`min-h-[36px] rounded-md px-3 text-xs font-semibold transition-colors ${
                  params.bgNeutralize
                    ? 'bg-cyan-500 text-slate-950'
                    : 'border border-slate-700 text-slate-300 hover:bg-slate-800'
                }`}
              >
                {params.bgNeutralize ? 'Active' : 'Off'}
              </button>
            </div>

            <SliderRow
              label="SCNR Green Cast Removal"
              value={params.scnrGreen}
              defaultValue={DEFAULT_EDIT_PARAMS.scnrGreen}
              min={0}
              max={1}
              step={0.02}
              formatValue={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => setField('scnrGreen', v)}
            />
            <SliderRow
              label="Color Temperature"
              value={params.temperature}
              defaultValue={DEFAULT_EDIT_PARAMS.temperature}
              min={-100}
              max={100}
              step={1}
              formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
              onChange={(v) => setField('temperature', v)}
            />
            <SliderRow
              label="Tint (Green / Magenta)"
              value={params.tint}
              defaultValue={DEFAULT_EDIT_PARAMS.tint}
              min={-100}
              max={100}
              step={1}
              formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
              onChange={(v) => setField('tint', v)}
            />
            <SliderRow
              label="Vibrance"
              value={params.vibrance}
              defaultValue={DEFAULT_EDIT_PARAMS.vibrance}
              min={-100}
              max={100}
              step={1}
              formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
              onChange={(v) => setField('vibrance', v)}
            />
            <SliderRow
              label="Saturation"
              value={params.saturation}
              defaultValue={DEFAULT_EDIT_PARAMS.saturation}
              min={-100}
              max={100}
              step={1}
              formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
              onChange={(v) => setField('saturation', v)}
            />
          </div>
        )}

        {activeTab === 'detail' && (
          <div className="space-y-4">
            <SliderRow
              label="Wavelet Fine Detail"
              value={params.waveletFine}
              defaultValue={DEFAULT_EDIT_PARAMS.waveletFine}
              min={0}
              max={2}
              step={0.05}
              formatValue={(v) => v.toFixed(2)}
              onChange={(v) => setField('waveletFine', v)}
            />
            <SliderRow
              label="Wavelet Medium Structure"
              value={params.waveletMedium}
              defaultValue={DEFAULT_EDIT_PARAMS.waveletMedium}
              min={0}
              max={2}
              step={0.05}
              formatValue={(v) => v.toFixed(2)}
              onChange={(v) => setField('waveletMedium', v)}
            />
            <SliderRow
              label="Unsharp Deconvolution"
              value={params.sharpen}
              defaultValue={DEFAULT_EDIT_PARAMS.sharpen}
              min={0}
              max={2}
              step={0.05}
              formatValue={(v) => v.toFixed(2)}
              onChange={(v) => setField('sharpen', v)}
            />
            <SliderRow
              label="Local HDR Contrast"
              value={params.localContrast}
              defaultValue={DEFAULT_EDIT_PARAMS.localContrast}
              min={0}
              max={1}
              step={0.02}
              formatValue={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => setField('localContrast', v)}
            />
            <SliderRow
              label="Star Halo Reduction"
              value={params.starReduction}
              defaultValue={DEFAULT_EDIT_PARAMS.starReduction}
              min={0}
              max={1}
              step={0.02}
              formatValue={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => setField('starReduction', v)}
            />
            <SliderRow
              label="Luminance Noise Reduction"
              value={params.lumaDenoise}
              defaultValue={DEFAULT_EDIT_PARAMS.lumaDenoise}
              min={0}
              max={1}
              step={0.02}
              formatValue={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => setField('lumaDenoise', v)}
            />
            <SliderRow
              label="Chroma Noise Reduction"
              value={params.chromaDenoise}
              defaultValue={DEFAULT_EDIT_PARAMS.chromaDenoise}
              min={0}
              max={1}
              step={0.02}
              formatValue={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => setField('chromaDenoise', v)}
            />
          </div>
        )}

        {activeTab === 'scale' && (
          <div className="space-y-5">
            <div>
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-200">Super-Resolution Upscale</span>
                <span className="font-mono text-cyan-300">
                  {outW} × {outH} px
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5 rounded-lg border border-slate-800 bg-[#07090E] p-1">
                {([1, 2, 4] as UpscaleFactor[]).map((factor) => (
                  <button
                    key={factor}
                    type="button"
                    onClick={() => setField('upscaleFactor', factor)}
                    className={`min-h-[42px] rounded-md text-xs font-semibold transition-colors ${
                      params.upscaleFactor === factor
                        ? 'bg-cyan-500 text-slate-950'
                        : 'text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    {factor === 1 ? '1x Native' : `${factor}x Upscale`}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-2 block text-xs font-medium text-slate-300">Resampling Kernel</label>
              <div className="space-y-1.5">
                {(
                  [
                    {
                      id: 'astro-detail',
                      title: 'Astro Edge-Enhance',
                      desc: 'Lanczos-3 + anti-ringing deconvolution',
                    },
                    {
                      id: 'lanczos3',
                      title: 'Lanczos-3 Sinc',
                      desc: 'Sharpest star PSF preservation',
                    },
                    {
                      id: 'bicubic',
                      title: 'Bicubic Catmull-Rom',
                      desc: 'Smooth continuous nebula gradients',
                    },
                  ] as {id: UpscaleMethod; title: string; desc: string}[]
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setField('upscaleMethod', m.id)}
                    className={`flex w-full items-center justify-between rounded-lg border px-3 py-2.5 text-left transition-colors ${
                      params.upscaleMethod === m.id
                        ? 'border-cyan-500 bg-cyan-500/12 text-slate-100'
                        : 'border-slate-800 bg-[#07090E] text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-semibold">{m.title}</div>
                      <div className="text-[11px] text-slate-400">{m.desc}</div>
                    </div>
                    {params.upscaleMethod === m.id && <Sparkles className="h-4 w-4 text-cyan-400 shrink-0" />}
                  </button>
                ))}
              </div>
            </div>

            <div className="h-px bg-slate-800/80" />

            <div>
              <label className="mb-2 block text-xs font-semibold text-slate-200">Orientation &amp; Framing</label>
              <div className="grid grid-cols-4 gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    onChange((p) => ({
                      ...p,
                      rotation: ((p.rotation + 270) % 360) as 0 | 90 | 180 | 270,
                    }))
                  }
                  title="Rotate 90° CCW"
                  className="flex min-h-[44px] items-center justify-center rounded-lg border border-slate-800 bg-[#07090E] text-slate-300 hover:border-slate-600 hover:text-white"
                >
                  <RotateCcw className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onChange((p) => ({
                      ...p,
                      rotation: ((p.rotation + 90) % 360) as 0 | 90 | 180 | 270,
                    }))
                  }
                  title="Rotate 90° CW"
                  className="flex min-h-[44px] items-center justify-center rounded-lg border border-slate-800 bg-[#07090E] text-slate-300 hover:border-slate-600 hover:text-white"
                >
                  <RotateCw className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setField('flipH', !params.flipH)}
                  title="Flip Horizontal"
                  className={`flex min-h-[44px] items-center justify-center rounded-lg border transition-colors ${
                    params.flipH
                      ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-800 bg-[#07090E] text-slate-300 hover:border-slate-600'
                  }`}
                >
                  <FlipHorizontal className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setField('flipV', !params.flipV)}
                  title="Flip Vertical"
                  className={`flex min-h-[44px] items-center justify-center rounded-lg border transition-colors ${
                    params.flipV
                      ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-800 bg-[#07090E] text-slate-300 hover:border-slate-600'
                  }`}
                >
                  <FlipVertical className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={onToggleCropMode}
                  className={`flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg border px-3 text-xs font-semibold transition-colors ${
                    cropMode
                      ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                      : 'border-slate-800 bg-[#07090E] text-slate-200 hover:border-slate-600'
                  }`}
                >
                  <CropIcon className="h-4 w-4" />
                  {cropMode ? 'Finish Crop Selection' : 'Interactive Crop Tool'}
                </button>
              </div>
              {(params.crop.x !== 0 ||
                params.crop.y !== 0 ||
                params.crop.w !== 1 ||
                params.crop.h !== 1) && (
                <button
                  type="button"
                  onClick={() => setField('crop', {x: 0, y: 0, w: 1, h: 1})}
                  className="min-h-[38px] w-full rounded-lg border border-slate-800 text-xs text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                >
                  Reset Crop Bounds
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
