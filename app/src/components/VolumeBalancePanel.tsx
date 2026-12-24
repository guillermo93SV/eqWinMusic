import type { CSSProperties } from 'react';
import { ShieldCheck, SlidersHorizontal, Sparkles, Volume2 } from 'lucide-react';
import { AudioMath } from '../core/models/AudioMath';

export interface VolumeBalancePanelProps {
  readonly preampDb: number;
  readonly balance: number;
  readonly limiterEnabled: boolean;
  readonly suggestedPreampDb: number;
  readonly onChangePreampDb: (preampDb: number) => void;
  readonly onChangeBalance: (balance: number) => void;
  readonly onToggleLimiter: () => void;
  readonly onApplyAutoPreamp: () => void;
}

export function VolumeBalancePanel({
  preampDb,
  balance,
  limiterEnabled,
  suggestedPreampDb,
  onChangePreampDb,
  onChangeBalance,
  onToggleLimiter,
  onApplyAutoPreamp,
}: VolumeBalancePanelProps) {
  const volumePct = AudioMath.preampDbToVolumePercent(preampDb);
  const isBoosting = volumePct > 100;
  const volProgress = `${(volumePct / 200) * 100}%`;
  const balanceProgress = `${((balance + 1) / 2) * 100}%`;

  const handleVolumeChange = (pct: number) => {
    onChangePreampDb(AudioMath.volumePercentToPreampDb(pct));
  };

  return (
    <section className="hw-card volume-panel bypass-dim" aria-label="Volume Booster and Stereo Balance">
      <div className="control-row">
        <div className="control-row-header">
          <label htmlFor="volume-booster-slider" className="control-label">
            <Volume2 size={14} aria-hidden="true" />
            <span>Volume Booster</span>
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
                  ? isBoosting
                    ? 'mini-badge-btn--amber'
                    : 'mini-badge-btn--active'
                  : ''
              }`}
              title="Anti-Clipping Soft Limiter"
              onClick={onToggleLimiter}
            >
              <ShieldCheck size={12} aria-hidden="true" />
              <span>Limiter {limiterEnabled ? 'ON' : 'OFF'}</span>
            </button>
            <span className={`value-pill mono ${isBoosting ? 'value-pill--boost' : ''}`}>
              {volumePct}% · {AudioMath.formatDb(preampDb)}
            </span>
          </div>
        </div>

        <input
          id="volume-booster-slider"
          type="range"
          min={0}
          max={200}
          step={1}
          value={volumePct}
          aria-valuetext={`${volumePct}% (${AudioMath.formatDb(preampDb)})`}
          className={`eq-range ${isBoosting ? 'eq-range--boost' : ''}`}
          style={{ '--slider-progress': volProgress } as CSSProperties}
          onChange={(e) => handleVolumeChange(Number(e.target.value))}
          onDoubleClick={() => onChangePreampDb(0)}
          title="Double-click to reset to 100% (0.0 dB)"
        />
      </div>

      <div className="control-row">
        <div className="control-row-header">
          <label htmlFor="stereo-balance-slider" className="control-label">
            <SlidersHorizontal size={14} aria-hidden="true" />
            <span>Stereo Balance</span>
          </label>
          <span className="value-pill mono">{AudioMath.formatBalance(balance)}</span>
        </div>

        <div className="balance-slider-wrap">
          <span className="balance-end" aria-hidden="true">L</span>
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
          <span className="balance-end" aria-hidden="true">R</span>
        </div>
      </div>
    </section>
  );
}
