import type { CSSProperties } from 'react';
import { Power, Trash2 } from 'lucide-react';
import { AudioMath } from '../core/models/AudioMath';
import type { ChannelMask, EqBandDto, FilterType } from '../core/models/AudioTypes';
import { EqBandModel } from '../core/models/EqBandModel';

export interface BandInspectorProps {
  readonly band: EqBandDto;
  readonly bandNumber: number;
  readonly canDelete: boolean;
  readonly onUpdateBand: (bandId: string, patch: Partial<EqBandDto>) => void;
  readonly onRemoveBand: (bandId: string) => void;
}

const FILTER_OPTIONS: readonly { value: FilterType; label: string }[] = [
  { value: 'peaking', label: 'Peaking' },
  { value: 'lowShelf', label: 'Low Shelf' },
  { value: 'highShelf', label: 'High Shelf' },
  { value: 'lowPass', label: 'Low Pass' },
  { value: 'highPass', label: 'High Pass' },
  { value: 'notch', label: 'Notch' },
  { value: 'bandPass', label: 'Band Pass' },
  { value: 'allPass', label: 'All Pass' },
];

const CHANNEL_OPTIONS: readonly { value: ChannelMask; label: string }[] = [
  { value: 'both', label: 'L+R' },
  { value: 'left', label: 'L' },
  { value: 'right', label: 'R' },
];

export function BandInspector({
  band,
  bandNumber,
  canDelete,
  onUpdateBand,
  onRemoveBand,
}: BandInspectorProps) {
  const logMin = Math.log10(EqBandModel.MIN_FREQ_HZ);
  const logMax = Math.log10(EqBandModel.MAX_FREQ_HZ);
  const freqNorm = (Math.log10(band.frequencyHz) - logMin) / (logMax - logMin);
  const gainNorm =
    (band.gainDb - EqBandModel.MIN_GAIN_DB) / (EqBandModel.MAX_GAIN_DB - EqBandModel.MIN_GAIN_DB);
  const qNorm =
    (Math.log10(band.qFactor) - Math.log10(EqBandModel.MIN_Q)) /
    (Math.log10(EqBandModel.MAX_Q) - Math.log10(EqBandModel.MIN_Q));

  return (
    <div className="band-inspector" aria-label={`Band ${bandNumber} inspector`}>
      <div className="inspector-top">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span className="value-pill mono">#{bandNumber}</span>
          <select
            className="inspector-select"
            aria-label="Filter type"
            value={band.filterType}
            onChange={(e) => onUpdateBand(band.id, { filterType: e.target.value as FilterType })}
          >
            {FILTER_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <div className="channel-segment" role="group" aria-label="Channel mask">
            {CHANNEL_OPTIONS.map((ch) => (
              <button
                key={ch.value}
                type="button"
                className={`channel-btn ${band.channelMask === ch.value ? 'channel-btn--active' : ''}`}
                onClick={() => onUpdateBand(band.id, { channelMask: ch.value })}
              >
                {ch.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={band.enabled}
            aria-label={band.enabled ? `Disable band ${bandNumber}` : `Enable band ${bandNumber}`}
            className={`mini-badge-btn ${band.enabled ? 'mini-badge-btn--active' : ''}`}
            onClick={() => onUpdateBand(band.id, { enabled: !band.enabled })}
          >
            <Power size={11} aria-hidden="true" />
          </button>

          {canDelete && (
            <button
              type="button"
              className="mini-badge-btn"
              onClick={() => onRemoveBand(band.id)}
              aria-label={`Remove band ${bandNumber}`}
            >
              <Trash2 size={11} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <div className="inspector-sliders">
        <div className="inspector-field">
          <div className="inspector-field-head">
            <span>Freq</span>
            <span className="mono">{AudioMath.formatFrequency(band.frequencyHz)}</span>
          </div>
          <input
            type="range"
            min={0}
            max={1000}
            value={Math.round(freqNorm * 1000)}
            aria-label="Band frequency"
            className="eq-range"
            style={{ '--slider-progress': `${freqNorm * 100}%` } as CSSProperties}
            onChange={(e) => {
              const ratio = Number(e.target.value) / 1000;
              const hz = Math.pow(10, logMin + ratio * (logMax - logMin));
              onUpdateBand(band.id, { frequencyHz: Math.round(hz) });
            }}
          />
        </div>

        <div className="inspector-field">
          <div className="inspector-field-head">
            <span>Gain</span>
            <span className="mono">{AudioMath.formatDb(band.gainDb)}</span>
          </div>
          <input
            type="range"
            min={EqBandModel.MIN_GAIN_DB}
            max={EqBandModel.MAX_GAIN_DB}
            step={0.1}
            value={band.gainDb}
            aria-label="Band gain"
            className="eq-range"
            style={{ '--slider-progress': `${gainNorm * 100}%` } as CSSProperties}
            onChange={(e) => onUpdateBand(band.id, { gainDb: Number(e.target.value) })}
            onDoubleClick={() => onUpdateBand(band.id, { gainDb: 0 })}
          />
        </div>

        <div className="inspector-field">
          <div className="inspector-field-head">
            <span>Q Factor</span>
            <span className="mono">{band.qFactor.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={0}
            max={1000}
            value={Math.round(qNorm * 1000)}
            aria-label="Band Q factor"
            className="eq-range"
            style={{ '--slider-progress': `${qNorm * 100}%` } as CSSProperties}
            onChange={(e) => {
              const ratio = Number(e.target.value) / 1000;
              const q = Math.pow(
                10,
                Math.log10(EqBandModel.MIN_Q) +
                  ratio * (Math.log10(EqBandModel.MAX_Q) - Math.log10(EqBandModel.MIN_Q)),
              );
              onUpdateBand(band.id, { qFactor: AudioMath.round(q, 2) });
            }}
            onDoubleClick={() => onUpdateBand(band.id, { qFactor: 1.41 })}
          />
        </div>
      </div>
    </div>
  );
}
