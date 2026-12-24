import type { CSSProperties } from 'react';
import { AudioMath } from '../core/models/AudioMath';
import type { EqBandDto } from '../core/models/AudioTypes';
import type { AuxPassFilterKind } from '../core/models/EqModeTemplates';
import type { AuxPassFilterPatch } from '../core/models/EqProfileModel';

export interface PassFilterStripProps {
  readonly hpfBand: EqBandDto;
  readonly lpfBand: EqBandDto;
  readonly onUpdateAuxFilter: (kind: AuxPassFilterKind, patch: AuxPassFilterPatch) => void;
}

interface FilterControlSpec {
  readonly kind: AuxPassFilterKind;
  readonly title: string;
  readonly subtitle: string;
  readonly band: EqBandDto;
  readonly minHz: number;
  readonly maxHz: number;
  readonly defaultHz: number;
}

const Q_MIN = 0.5;
const Q_MAX = 2.5;
const Q_DEFAULT = 0.707;

function freqToSliderNorm(freqHz: number, minHz: number, maxHz: number): number {
  const clamped = AudioMath.clamp(freqHz, minHz, maxHz);
  return (Math.log10(clamped) - Math.log10(minHz)) / (Math.log10(maxHz) - Math.log10(minHz));
}

function sliderNormToFreq(norm: number, minHz: number, maxHz: number): number {
  const ratio = AudioMath.clamp(norm, 0, 1);
  const hz = Math.pow(10, Math.log10(minHz) + ratio * (Math.log10(maxHz) - Math.log10(minHz)));
  return hz >= 1000 ? Math.round(hz / 50) * 50 : Math.round(hz);
}

/**
 * Compact hardware pass-filter strip combining High-Pass (subsonic protection)
 * and Low-Pass filters directly alongside Graphic / Basic EQ bands.
 */
export function PassFilterStrip({
  hpfBand,
  lpfBand,
  onUpdateAuxFilter,
}: PassFilterStripProps) {
  const specs: readonly FilterControlSpec[] = [
    {
      kind: 'highPass',
      title: 'High-Pass',
      subtitle: 'Subsonic Cut',
      band: hpfBand,
      minHz: 20,
      maxHz: 300,
      defaultHz: 24,
    },
    {
      kind: 'lowPass',
      title: 'Low-Pass',
      subtitle: 'Treble Roll-Off',
      band: lpfBand,
      minHz: 300,
      maxHz: 20000,
      defaultHz: 14000,
    },
  ];

  return (
    <div className="pass-filter-strip" role="region" aria-label="High-Pass and Low-Pass Filters">
      {specs.map(({ kind, title, subtitle, band, minHz, maxHz, defaultHz }) => {
        const freqNorm = freqToSliderNorm(band.frequencyHz, minHz, maxHz);
        const clampedQ = AudioMath.clamp(band.qFactor, Q_MIN, Q_MAX);
        const qNorm = (clampedQ - Q_MIN) / (Q_MAX - Q_MIN);

        return (
          <div
            key={kind}
            className={`pass-filter-card ${band.enabled ? 'pass-filter-card--active' : ''}`}
          >
            <div className="pass-filter-head">
              <div>
                <div className="pass-filter-title">{title}</div>
                <div className="pass-filter-sub">{subtitle}</div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={band.enabled}
                aria-label={`Toggle ${title} filter`}
                className={`mini-badge-btn ${band.enabled ? 'mini-badge-btn--active' : ''}`}
                onClick={() => onUpdateAuxFilter(kind, { enabled: !band.enabled })}
              >
                {band.enabled ? 'ON' : 'OFF'}
              </button>
            </div>

            <div className="pass-filter-controls">
              <div className="inspector-field">
                <div className="inspector-field-head">
                  <span>Cutoff</span>
                  <span className="mono">{AudioMath.formatFrequency(band.frequencyHz)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1000}
                  value={Math.round(freqNorm * 1000)}
                  aria-label={`${title} cutoff frequency`}
                  aria-valuetext={AudioMath.formatFrequency(band.frequencyHz)}
                  className={`eq-range ${!band.enabled ? 'eq-range--muted' : ''}`}
                  style={{ '--slider-progress': `${freqNorm * 100}%` } as CSSProperties}
                  onChange={(e) => {
                    const nextHz = sliderNormToFreq(Number(e.target.value) / 1000, minHz, maxHz);
                    onUpdateAuxFilter(kind, { frequencyHz: nextHz, enabled: true });
                  }}
                  onDoubleClick={() => onUpdateAuxFilter(kind, { frequencyHz: defaultHz })}
                  title={`Double-click to reset to ${AudioMath.formatFrequency(defaultHz)}`}
                />
              </div>

              <div className="inspector-field">
                <div className="inspector-field-head">
                  <span>Q Slope</span>
                  <span className="mono">Q {clampedQ.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={Q_MIN}
                  max={Q_MAX}
                  step={0.05}
                  value={clampedQ}
                  aria-label={`${title} Q factor`}
                  aria-valuetext={`Q ${clampedQ.toFixed(2)}`}
                  className={`eq-range ${!band.enabled ? 'eq-range--muted' : ''}`}
                  style={{ '--slider-progress': `${qNorm * 100}%` } as CSSProperties}
                  onChange={(e) =>
                    onUpdateAuxFilter(kind, { qFactor: Number(e.target.value), enabled: true })
                  }
                  onDoubleClick={() => onUpdateAuxFilter(kind, { qFactor: Q_DEFAULT })}
                  title="Double-click to reset to Butterworth Q 0.71"
                />
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
