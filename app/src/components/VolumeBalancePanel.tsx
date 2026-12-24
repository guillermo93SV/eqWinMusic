import type { CSSProperties } from 'react';
import {
  Gauge,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { AudioMath } from '../core/models/AudioMath';
import type { MasterVolumeDto } from '../core/models/AudioTypes';

export interface VolumeBalancePanelProps {
  readonly masterVolume: MasterVolumeDto;
  readonly preampDb: number;
  readonly balance: number;
  readonly limiterEnabled: boolean;
  readonly engineActive: boolean;
  readonly limiterGainReductionDb: number;
  readonly suggestedPreampDb: number;
  readonly onChangeMasterVolume: (level: number) => void;
  readonly onToggleMasterMute: (muted: boolean) => void;
  readonly onChangePreampDb: (preampDb: number) => void;
  readonly onChangeBalance: (balance: number) => void;
  readonly onToggleLimiter: () => void;
  readonly onApplyAutoPreamp: () => void;
}

const PREAMP_UI_MIN = -12;
const PREAMP_UI_MAX = 12;

export function VolumeBalancePanel({
  masterVolume,
  preampDb,
  balance,
  limiterEnabled,
  engineActive,
  limiterGainReductionDb,
  suggestedPreampDb,
  onChangeMasterVolume,
  onToggleMasterMute,
  onChangePreampDb,
  onChangeBalance,
  onToggleLimiter,
  onApplyAutoPreamp,
}: VolumeBalancePanelProps) {
  const masterPct = Math.round(AudioMath.clamp(masterVolume.level, 0, 1) * 100);
  const clampedPreamp = AudioMath.clamp(preampDb, PREAMP_UI_MIN, PREAMP_UI_MAX);
  const isBoosting = clampedPreamp > 0.1;
  const preampProgress = `${((clampedPreamp - PREAMP_UI_MIN) / (PREAMP_UI_MAX - PREAMP_UI_MIN)) * 100}%`;
  const balanceProgress = `${((balance + 1) / 2) * 100}%`;

  const grAbs = Math.abs(limiterGainReductionDb);
  const isLimitingActive = limiterEnabled && grAbs >= 0.1;
  const formattedGr = `GR -${grAbs < 0.05 ? '0.0' : grAbs.toFixed(1)} dB`;

  return (
    <section
      className="hw-card volume-panel"
      aria-label="Windows Master Volume, DSP Preamp Booster, and Stereo Balance"
    >
      {/* 1. Windows System Master Output Volume */}
      <div className="control-row">
        <div className="control-row-header">
          <label htmlFor="master-volume-slider" className="control-label">
            <Volume2 size={14} aria-hidden="true" />
            <span>Master Volume</span>
            <span className="section-tag">Windows</span>
          </label>
          <span className={`value-pill mono ${masterVolume.muted ? 'value-pill--danger' : ''}`}>
            {masterVolume.muted ? 'MUTED' : `${masterPct}%`}
          </span>
        </div>

        <div className="master-slider-wrap">
          <button
            type="button"
            className={`icon-btn icon-btn--sm ${masterVolume.muted ? 'icon-btn--danger' : ''}`}
            aria-label={masterVolume.muted ? 'Unmute master volume' : 'Mute master volume'}
            onClick={() => onToggleMasterMute(!masterVolume.muted)}
          >
            {masterVolume.muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
          </button>

          <input
            id="master-volume-slider"
            type="range"
            min={0}
            max={100}
            step={1}
            value={masterPct}
            aria-valuetext={masterVolume.muted ? 'Muted' : `${masterPct}%`}
            className={`eq-range eq-range--master ${masterVolume.muted ? 'eq-range--muted' : ''}`}
            style={{ '--slider-progress': `${masterPct}%` } as CSSProperties}
            onChange={(e) => onChangeMasterVolume(Number(e.target.value) / 100)}
          />
        </div>
      </div>

      <div className="panel-divider" aria-hidden="true" />

      {/* 2. DSP Preamp / Booster (-12 dB .. +12 dB) + Live Limiter GR */}
      <div className="control-row bypass-dim">
        <div className="control-row-header">
          <label htmlFor="dsp-preamp-slider" className="control-label">
            <Gauge size={14} aria-hidden="true" />
            <span>DSP Preamp</span>
          </label>
          <div className="control-actions">
            {suggestedPreampDb < -0.2 && Math.abs(preampDb - suggestedPreampDb) > 0.3 && (
              <button
                type="button"
                className="mini-badge-btn"
                title={`Apply ${AudioMath.formatDb(suggestedPreampDb)} headroom to prevent clipping`}
                onClick={onApplyAutoPreamp}
              >
                <Sparkles size={11} aria-hidden="true" />
                <span>Auto {AudioMath.formatDb(suggestedPreampDb)}</span>
              </button>
            )}
            <button
              type="button"
              role="switch"
              aria-checked={limiterEnabled}
              className={`mini-badge-btn ${
                limiterEnabled
                  ? isBoosting || isLimitingActive
                    ? 'mini-badge-btn--amber'
                    : 'mini-badge-btn--active'
                  : ''
              }`}
              title="Anti-Distortion Bass Limiter"
              onClick={onToggleLimiter}
            >
              <ShieldCheck size={12} aria-hidden="true" />
              <span>Limiter {limiterEnabled ? 'ON' : 'OFF'}</span>
            </button>
            {engineActive && (
              <span
                className={`gr-badge mono ${isLimitingActive ? 'gr-badge--active' : ''}`}
                title="Live Anti-Distortion Limiter Gain Reduction"
                aria-label={`Limiter gain reduction ${formattedGr}`}
              >
                {formattedGr}
              </span>
            )}
            <span className={`value-pill mono ${isBoosting ? 'value-pill--boost' : ''}`}>
              {AudioMath.formatDb(preampDb)}
            </span>
          </div>
        </div>

        <div className="preamp-slider-wrap">
          <span className="balance-end mono" aria-hidden="true">
            -12
          </span>
          <input
            id="dsp-preamp-slider"
            type="range"
            min={PREAMP_UI_MIN}
            max={PREAMP_UI_MAX}
            step={0.5}
            value={clampedPreamp}
            aria-valuetext={AudioMath.formatDb(preampDb)}
            className={`eq-range ${isBoosting ? 'eq-range--boost' : ''}`}
            style={{ '--slider-progress': preampProgress } as CSSProperties}
            onChange={(e) => onChangePreampDb(Number(e.target.value))}
            onDoubleClick={() => onChangePreampDb(0)}
            title="Double-click to reset to 0.0 dB unity gain"
          />
          <span className="balance-end mono" aria-hidden="true">
            +12
          </span>
        </div>
      </div>

      {/* 3. L / R Stereo Balance */}
      <div className="control-row bypass-dim">
        <div className="control-row-header">
          <label htmlFor="stereo-balance-slider" className="control-label">
            <SlidersHorizontal size={14} aria-hidden="true" />
            <span>Stereo Balance</span>
          </label>
          <span className="value-pill mono">{AudioMath.formatBalance(balance)}</span>
        </div>

        <div className="balance-slider-wrap">
          <span className="balance-end" aria-hidden="true">
            L
          </span>
          <input
            id="stereo-balance-slider"
            type="range"
            min={-100}
            max={100}
            step={1}
            value={Math.round(balance * 100)}
            aria-valuetext={AudioMath.formatBalance(balance)}
            className="eq-range"
            style={{ '--slider-progress': balanceProgress } as CSSProperties}
            onChange={(e) => onChangeBalance(Number(e.target.value) / 100)}
            onDoubleClick={() => onChangeBalance(0)}
            title="Double-click to reset to Center"
          />
          <span className="balance-end" aria-hidden="true">
            R
          </span>
        </div>
      </div>
    </section>
  );
}
