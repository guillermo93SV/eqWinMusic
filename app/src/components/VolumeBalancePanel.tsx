import type { CSSProperties } from 'react';
import { SlidersHorizontal, Volume2, VolumeX } from 'lucide-react';
import { AudioMath } from '../core/models/AudioMath';
import type { MasterVolumeDto } from '../core/models/AudioTypes';

export interface VolumeBalancePanelProps {
  readonly masterVolume: MasterVolumeDto;
  readonly balance: number;
  readonly onChangeMasterVolume: (level: number) => void;
  readonly onToggleMasterMute: (muted: boolean) => void;
  readonly onChangeBalance: (balance: number) => void;
}

/**
 * Slim hardware card dedicated to Windows System Master Output Volume
 * and L / R Stereo Balance.
 */
export function VolumeBalancePanel({
  masterVolume,
  balance,
  onChangeMasterVolume,
  onToggleMasterMute,
  onChangeBalance,
}: VolumeBalancePanelProps) {
  const masterPct = Math.round(AudioMath.clamp(masterVolume.level, 0, 1) * 100);
  const balanceProgress = `${((balance + 1) / 2) * 100}%`;

  return (
    <section
      className="hw-card volume-panel"
      aria-label="Windows Master Volume and Stereo Balance"
    >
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
