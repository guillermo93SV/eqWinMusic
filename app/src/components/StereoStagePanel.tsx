import type { CSSProperties } from 'react';
import { Headphones, MoveHorizontal } from 'lucide-react';
import type { StereoStageDto } from '../core/models/AudioTypes';
import { StereoStageModel } from '../core/models/StereoStageModel';

export interface StereoStagePanelProps {
  readonly stereoStage: StereoStageDto;
  readonly embedded?: boolean;
  readonly onChange: (patch: Partial<StereoStageDto>) => void;
}

/**
 * Hardware-styled Stereo Stage editor module ("Warm Copper-Rose" #C97B84):
 * Mid/Side Stereo Width (0% Mono .. 150% Wide) with visual spread bar,
 * Mono Bass Crossover (Off or 40..200 Hz), and Headphone Crossfeed (0..100%).
 */
export function StereoStagePanel({
  stereoStage,
  embedded = false,
  onChange,
}: StereoStagePanelProps) {
  const widthPct = Math.round(stereoStage.width * 100);
  const widthNorm = (stereoStage.width / StereoStageModel.MAX_WIDTH) * 100;
  const widthLabel = StereoStageModel.getWidthLabel(stereoStage.width);

  const monoEnabled = stereoStage.monoBassHz > 0;
  const monoDisplayHz = monoEnabled
    ? stereoStage.monoBassHz
    : StereoStageModel.DEFAULT_MONO_BASS_HZ;
  const monoNorm =
    ((monoDisplayHz - StereoStageModel.MIN_MONO_BASS_HZ) /
      (StereoStageModel.MAX_MONO_BASS_HZ - StereoStageModel.MIN_MONO_BASS_HZ)) *
    100;

  const crossfeedPct = Math.round(stereoStage.crossfeed * 100);

  // Visual M/S spread bar spans symmetrically outward from center (width 8%..100%)
  const spreadSpanPct = Math.max(8, Math.min(100, (stereoStage.width / 1.5) * 100));

  return (
    <section
      className={`${embedded ? 'module-editor-panel' : 'hw-card stereo-card bypass-dim'} ${
        stereoStage.enabled ? 'stereo-card--active' : ''
      }`}
      aria-label="Stereo Stage Spatial Processor"
    >
      <div className="epicenter-header">
        <div className="epicenter-title-static">
          <span
            className={`stereo-led ${stereoStage.enabled ? 'stereo-led--on' : ''}`}
            aria-hidden="true"
          />
          <MoveHorizontal size={14} className="stereo-icon" aria-hidden="true" />
          <span className="epicenter-name">STEREO STAGE</span>
          <span className="epicenter-sub">Mid/Side Width · Mono Bass · Crossfeed</span>
        </div>

        <div className="control-actions">
          <span className={`value-pill mono ${stereoStage.enabled ? 'value-pill--rose' : ''}`}>
            {widthPct}% · {monoEnabled ? `<${Math.round(stereoStage.monoBassHz)} Hz` : 'Full'}
          </span>

          <button
            type="button"
            role="switch"
            aria-checked={stereoStage.enabled}
            aria-label="Toggle Stereo Stage processor"
            className={`mini-badge-btn ${stereoStage.enabled ? 'mini-badge-btn--rose' : ''}`}
            onClick={() => onChange({ enabled: !stereoStage.enabled })}
          >
            {stereoStage.enabled ? 'ON' : 'OFF'}
          </button>
        </div>
      </div>

      {/* Visual Mid/Side Stereo Spread Indicator */}
      <div className="stereo-spread-card">
        <div className="inspector-field-head">
          <span>
            Stereo Width <span className="stereo-mode-tag">{widthLabel}</span>
          </span>
          <span className="mono">{widthPct}%</span>
        </div>

        <div className="stereo-spread-meter" aria-hidden="true">
          <span className="stereo-spread-end mono">L</span>
          <div className="stereo-spread-track">
            <div className="stereo-spread-center" />
            <div
              className={`stereo-spread-span ${
                stereoStage.enabled ? 'stereo-spread-span--active' : ''
              }`}
              style={{ width: `${spreadSpanPct}%` }}
            />
          </div>
          <span className="stereo-spread-end mono">R</span>
        </div>

        <div className="preamp-slider-wrap">
          <span className="balance-end mono" aria-hidden="true">
            0%
          </span>
          <input
            type="range"
            min={0}
            max={150}
            step={1}
            value={widthPct}
            aria-label="Stereo width percentage"
            aria-valuetext={`${widthPct}% (${widthLabel})`}
            className={`eq-range ${stereoStage.enabled ? 'eq-range--rose' : 'eq-range--muted'}`}
            style={{ '--slider-progress': `${widthNorm}%` } as CSSProperties}
            onChange={(e) => onChange({ width: Number(e.target.value) / 100, enabled: true })}
            onDoubleClick={() => onChange({ width: 1.0 })}
          />
          <span className="balance-end mono" aria-hidden="true">
            150%
          </span>
        </div>
      </div>

      {/* Bottom 2-Column Grid: Mono Bass Crossover + Headphone Crossfeed */}
      <div className="stereo-dual-grid">
        {/* Mono Bass Crossover */}
        <div className="output-control-card">
          <div className="epicenter-leveler-head">
            <span className="control-label">Mono Bass Crossover</span>
            <div className="control-actions">
              <span className="mono stereo-small-val">
                {monoEnabled ? `<${Math.round(stereoStage.monoBassHz)} Hz` : 'Off'}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={monoEnabled}
                aria-label="Toggle mono bass crossover"
                className={`mini-badge-btn ${monoEnabled ? 'mini-badge-btn--rose' : ''}`}
                onClick={() =>
                  onChange({
                    monoBassHz: monoEnabled ? 0 : StereoStageModel.DEFAULT_MONO_BASS_HZ,
                    enabled: true,
                  })
                }
              >
                {monoEnabled ? 'ON' : 'OFF'}
              </button>
            </div>
          </div>

          <input
            type="range"
            min={StereoStageModel.MIN_MONO_BASS_HZ}
            max={StereoStageModel.MAX_MONO_BASS_HZ}
            step={5}
            value={monoDisplayHz}
            aria-label="Mono bass crossover frequency"
            aria-valuetext={monoEnabled ? `${Math.round(monoDisplayHz)} Hz` : 'Off'}
            className={`eq-range ${
              stereoStage.enabled && monoEnabled ? 'eq-range--rose' : 'eq-range--muted'
            }`}
            style={{ '--slider-progress': `${monoNorm}%` } as CSSProperties}
            onChange={(e) => onChange({ monoBassHz: Number(e.target.value), enabled: true })}
            onDoubleClick={() =>
              onChange({ monoBassHz: StereoStageModel.DEFAULT_MONO_BASS_HZ, enabled: true })
            }
          />
        </div>

        {/* Headphone Crossfeed */}
        <div className="output-control-card">
          <div className="epicenter-leveler-head">
            <span className="control-label">
              <Headphones size={12} aria-hidden="true" />
              <span>Headphone Crossfeed</span>
            </span>
            <span className="mono stereo-small-val">
              {crossfeedPct === 0 ? 'Off' : `${crossfeedPct}%`}
            </span>
          </div>

          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={crossfeedPct}
            aria-label="Headphone crossfeed bleed amount"
            aria-valuetext={crossfeedPct === 0 ? 'Off' : `${crossfeedPct}%`}
            className={`eq-range ${
              stereoStage.enabled && crossfeedPct > 0 ? 'eq-range--rose' : 'eq-range--muted'
            }`}
            style={{ '--slider-progress': `${crossfeedPct}%` } as CSSProperties}
            onChange={(e) => onChange({ crossfeed: Number(e.target.value) / 100, enabled: true })}
            onDoubleClick={() => onChange({ crossfeed: 0 })}
          />
        </div>
      </div>

      <div className="editor-micro-hint">
        Keeps sub-bass phase-locked center while widening mids/highs · Double-click slider to reset
      </div>
    </section>
  );
}
