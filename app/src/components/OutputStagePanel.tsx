import type { CSSProperties } from 'react';
import { Gauge, ShieldCheck, SlidersHorizontal, Sparkles } from 'lucide-react';
import { OutputMeterMath } from '../core/dsp/OutputMeterMath';
import { AudioMath } from '../core/models/AudioMath';
import type { EpicenterDto } from '../core/models/AudioTypes';
import { EpicenterModel } from '../core/models/EpicenterModel';

export interface OutputStagePanelProps {
  readonly preampDb: number;
  readonly suggestedPreampDb: number;
  readonly limiterEnabled: boolean;
  readonly limiterGainReductionDb: number;
  readonly engineActive: boolean;
  readonly epicenter: EpicenterDto;
  readonly balance: number;
  readonly clipLatched: boolean;
  readonly embedded?: boolean;
  readonly onChangePreampDb: (preampDb: number) => void;
  readonly onToggleLimiter: () => void;
  readonly onApplyAutoPreamp: () => void;
  readonly onChangePfmHz: (pfmSubsonicHz: number) => void;
  readonly onChangeBalance: (balance: number) => void;
  readonly onResetClip: () => void;
}

const PREAMP_MIN = -18;
const PREAMP_MAX = 12;

/**
 * Focused PFM + Output Gain + Anti-Clipping Limiter editor module.
 * Pairs with MasterOutputVisualizer (which hosts the unified spectrum & L/R dBFS meters).
 */
export function OutputStagePanel({
  preampDb,
  suggestedPreampDb,
  limiterEnabled,
  limiterGainReductionDb,
  engineActive,
  epicenter,
  balance,
  clipLatched,
  embedded = false,
  onChangePreampDb,
  onToggleLimiter,
  onApplyAutoPreamp,
  onChangePfmHz,
  onChangeBalance,
  onResetClip,
}: OutputStagePanelProps) {
  const clampedPreamp = AudioMath.clamp(preampDb, PREAMP_MIN, PREAMP_MAX);
  const isBoosting = clampedPreamp > 0.1;
  const preampProgress = `${((clampedPreamp - PREAMP_MIN) / (PREAMP_MAX - PREAMP_MIN)) * 100}%`;
  const eqPeakBoostDb = Math.abs(suggestedPreampDb);
  const showAutoHeadroom =
    suggestedPreampDb < -0.2 && Math.abs(preampDb - suggestedPreampDb) > 0.3;

  const grAbs = Math.abs(limiterGainReductionDb);
  const grPercent =
    engineActive && limiterEnabled
      ? OutputMeterMath.gainReductionToPercent(limiterGainReductionDb)
      : 0;
  const isLimitingActive = engineActive && limiterEnabled && grAbs >= 0.1;
  const formattedGr = `GR -${grAbs < 0.05 ? '0.0' : grAbs.toFixed(1)} dB`;

  const pfmPct = `${
    ((epicenter.pfmSubsonicHz - EpicenterModel.MIN_PFM_HZ) /
      (EpicenterModel.MAX_PFM_HZ - EpicenterModel.MIN_PFM_HZ)) *
    100
  }%`;
  const balanceProgress = `${((balance + 1) / 2) * 100}%`;

  return (
    <section
      className={embedded ? 'module-editor-panel output-stage' : 'hw-card output-stage bypass-dim'}
      aria-label="Output Gain, PFM Subsonic, and Anti-Clipping Limiter"
    >
      <div className="output-stage-head">
        <div className="epicenter-title-static">
          <span
            className={`output-led ${limiterEnabled ? 'output-led--on' : ''}`}
            aria-hidden="true"
          />
          <Gauge size={14} className="output-icon" aria-hidden="true" />
          <span className="epicenter-name">PFM + LIMITER</span>
          <span className="epicenter-sub">Output Headroom &amp; Protection</span>
        </div>

        <div className="control-actions">
          <button
            type="button"
            className={`clip-led ${clipLatched ? 'clip-led--tripped' : ''}`}
            onClick={onResetClip}
            aria-label={clipLatched ? 'Clear clipping indicator' : 'Output clip guard clear'}
          >
            {clipLatched ? 'CLIP · RESET' : 'CLIP SAFE'}
          </button>
        </div>
      </div>

      {/* Output Gain / Preamp Slider (-18 dB .. +12 dB) + Headroom Advisor */}
      <div className="output-control-card">
        <div className="control-row">
          <div className="control-row-header">
            <label htmlFor="output-preamp-slider" className="control-label">
              <span>Output Gain</span>
              {eqPeakBoostDb > 0.2 && (
                <span className="eq-peak-chip mono">EQ Peak +{eqPeakBoostDb.toFixed(1)} dB</span>
              )}
            </label>

            <div className="control-actions">
              {showAutoHeadroom && (
                <button
                  type="button"
                  className="mini-badge-btn mini-badge-btn--violet"
                  onClick={onApplyAutoPreamp}
                >
                  <Sparkles size={11} aria-hidden="true" />
                  <span>Auto-Headroom {AudioMath.formatDb(suggestedPreampDb)}</span>
                </button>
              )}
              <span className={`value-pill mono ${isBoosting ? 'value-pill--boost' : ''}`}>
                {AudioMath.formatDb(preampDb)}
              </span>
            </div>
          </div>

          <div className="preamp-slider-wrap">
            <span className="balance-end mono" aria-hidden="true">
              -18
            </span>
            <input
              id="output-preamp-slider"
              type="range"
              min={PREAMP_MIN}
              max={PREAMP_MAX}
              step={0.5}
              value={clampedPreamp}
              aria-label="Output gain dB"
              aria-valuetext={AudioMath.formatDb(preampDb)}
              className={`eq-range ${isBoosting ? 'eq-range--boost' : 'eq-range--violet'}`}
              style={{ '--slider-progress': preampProgress } as CSSProperties}
              onChange={(e) => onChangePreampDb(Number(e.target.value))}
              onDoubleClick={() => onChangePreampDb(0)}
            />
            <span className="balance-end mono" aria-hidden="true">
              +12
            </span>
          </div>
        </div>
      </div>

      {/* Limiter Toggle + Reverse-Filling Gain Reduction (GR) Meter */}
      <div className="output-control-card">
        <div className="limiter-gr-row">
          <button
            type="button"
            role="switch"
            aria-checked={limiterEnabled}
            aria-label="Toggle anti-distortion soft limiter"
            className={`mini-badge-btn ${
              limiterEnabled
                ? isLimitingActive
                  ? 'mini-badge-btn--amber'
                  : 'mini-badge-btn--violet'
                : ''
            }`}
            onClick={onToggleLimiter}
          >
            <ShieldCheck size={12} aria-hidden="true" />
            <span>Limiter {limiterEnabled ? 'ON' : 'OFF'}</span>
          </button>

          <div
            className="gr-meter-track"
            role="meter"
            aria-label="Limiter gain reduction"
            aria-valuemin={-12}
            aria-valuemax={0}
            aria-valuenow={-grAbs}
          >
            <div className="gr-meter-fill" style={{ width: `${grPercent}%` }} />
          </div>

          <span className={`gr-badge mono ${isLimitingActive ? 'gr-badge--active' : ''}`}>
            {formattedGr}
          </span>
        </div>
      </div>

      {/* PFM Subsonic Guard + Stereo Balance Grid */}
      <div className="output-dual-grid">
        <div className="output-control-card">
          <div className="inspector-field-head">
            <span>PFM Subsonic (24 dB/oct)</span>
            <span className="mono">
              {Math.round(epicenter.pfmSubsonicHz)} Hz{' '}
              <span className="epicenter-det">
                ({epicenter.enabled ? 'Active' : 'Linked'})
              </span>
            </span>
          </div>
          <input
            type="range"
            min={EpicenterModel.MIN_PFM_HZ}
            max={EpicenterModel.MAX_PFM_HZ}
            step={1}
            value={epicenter.pfmSubsonicHz}
            aria-label="PFM subsonic cutoff frequency"
            aria-valuetext={`${Math.round(epicenter.pfmSubsonicHz)} Hz`}
            className={`eq-range ${epicenter.enabled ? 'eq-range--violet' : 'eq-range--muted'}`}
            style={{ '--slider-progress': pfmPct } as CSSProperties}
            onChange={(e) => onChangePfmHz(Number(e.target.value))}
            onDoubleClick={() => onChangePfmHz(EpicenterModel.DEFAULTS.pfmSubsonicHz)}
          />
        </div>

        <div className="output-control-card">
          <div className="inspector-field-head">
            <span className="control-label">
              <SlidersHorizontal size={12} aria-hidden="true" />
              <span>Stereo Balance</span>
            </span>
            <span className="mono">{AudioMath.formatBalance(balance)}</span>
          </div>
          <div className="balance-slider-wrap">
            <span className="balance-end" aria-hidden="true">
              L
            </span>
            <input
              type="range"
              min={-100}
              max={100}
              step={1}
              value={Math.round(balance * 100)}
              aria-label="Stereo balance"
              aria-valuetext={AudioMath.formatBalance(balance)}
              className="eq-range eq-range--violet"
              style={{ '--slider-progress': balanceProgress } as CSSProperties}
              onChange={(e) => onChangeBalance(Number(e.target.value) / 100)}
              onDoubleClick={() => onChangeBalance(0)}
            />
            <span className="balance-end" aria-hidden="true">
              R
            </span>
          </div>
        </div>
      </div>

      <div className="editor-micro-hint">
        Soft-knee limiter prevents DAC clipping · Double-click any slider to reset
      </div>
    </section>
  );
}
