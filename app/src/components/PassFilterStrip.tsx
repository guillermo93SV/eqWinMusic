import type { CSSProperties } from 'react';
import { AudioMath } from '../core/models/AudioMath';
import type { EqBandDto, FilterType } from '../core/models/AudioTypes';
import type { AuxPassFilterKind } from '../core/models/EqModeTemplates';
import type { AuxPassFilterPatch } from '../core/models/EqProfileModel';

export interface PassFilterStripProps {
  readonly hpfBand: EqBandDto;
  readonly lpfBand: EqBandDto;
  readonly onUpdateAuxFilter: (kind: AuxPassFilterKind, patch: AuxPassFilterPatch) => void;
}

interface ContourSpec {
  readonly kind: 'low' | 'high';
  readonly shelfTitle: string;
  readonly cutTitle: string;
  readonly subtitle: string;
  readonly shelfType: FilterType;
  readonly cutType: FilterType;
  readonly band: EqBandDto;
  readonly shelfMinHz: number;
  readonly shelfMaxHz: number;
  readonly shelfDefaultHz: number;
  readonly cutMinHz: number;
  readonly cutMaxHz: number;
  readonly cutDefaultHz: number;
  readonly accentClass: string;
}

const GAIN_MIN = -12;
const GAIN_MAX = 12;
const SHELF_Q_MIN = 0.4;
const SHELF_Q_MAX = 1.5;
const CUT_Q_MIN = 0.5;
const CUT_Q_MAX = 2.5;
const Q_DEFAULT = 0.71;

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
 * Dual broad-contour shelf strip (Low Shelf on Left = Bass, High Shelf on Right = Treble)
 * with 1-click Shelf/Cut mode toggle for uniform tonal lift/cut or subsonic/treble roll-off.
 */
export function PassFilterStrip({
  hpfBand,
  lpfBand,
  onUpdateAuxFilter,
}: PassFilterStripProps) {
  const specs: readonly ContourSpec[] = [
    {
      kind: 'low',
      shelfTitle: 'Low Shelf',
      cutTitle: 'Low Cut',
      subtitle: 'Bass Contour',
      shelfType: 'lowShelf',
      cutType: 'highPass',
      band: hpfBand,
      shelfMinHz: 30,
      shelfMaxHz: 400,
      shelfDefaultHz: 100,
      cutMinHz: 20,
      cutMaxHz: 300,
      cutDefaultHz: 28,
      accentClass: 'pass-filter-card--low',
    },
    {
      kind: 'high',
      shelfTitle: 'High Shelf',
      cutTitle: 'High Cut',
      subtitle: 'Treble Contour',
      shelfType: 'highShelf',
      cutType: 'lowPass',
      band: lpfBand,
      shelfMinHz: 1500,
      shelfMaxHz: 16000,
      shelfDefaultHz: 8000,
      cutMinHz: 300,
      cutMaxHz: 20000,
      cutDefaultHz: 14000,
      accentClass: 'pass-filter-card--high',
    },
  ];

  return (
    <div className="pass-filter-strip" role="region" aria-label="Low Shelf and High Shelf Contours">
      {specs.map((spec) => {
        const isCutMode = spec.band.filterType === spec.cutType;
        const title = isCutMode ? spec.cutTitle : spec.shelfTitle;
        const minHz = isCutMode ? spec.cutMinHz : spec.shelfMinHz;
        const maxHz = isCutMode ? spec.cutMaxHz : spec.shelfMaxHz;
        const defaultHz = isCutMode ? spec.cutDefaultHz : spec.shelfDefaultHz;
        const qMin = isCutMode ? CUT_Q_MIN : SHELF_Q_MIN;
        const qMax = isCutMode ? CUT_Q_MAX : SHELF_Q_MAX;

        const freqNorm = freqToSliderNorm(spec.band.frequencyHz, minHz, maxHz);
        const clampedGain = AudioMath.clamp(spec.band.gainDb, GAIN_MIN, GAIN_MAX);
        const gainNorm = (clampedGain - GAIN_MIN) / (GAIN_MAX - GAIN_MIN);
        const clampedQ = AudioMath.clamp(spec.band.qFactor, qMin, qMax);
        const qNorm = (clampedQ - qMin) / (qMax - qMin);

        const handleModeSwitch = (targetMode: 'shelf' | 'cut') => {
          if (targetMode === 'shelf') {
            onUpdateAuxFilter(spec.kind, {
              filterType: spec.shelfType,
              frequencyHz: AudioMath.clamp(
                spec.band.frequencyHz < spec.shelfMinHz || spec.band.frequencyHz > spec.shelfMaxHz
                  ? spec.shelfDefaultHz
                  : spec.band.frequencyHz,
                spec.shelfMinHz,
                spec.shelfMaxHz,
              ),
              qFactor: Q_DEFAULT,
            });
          } else {
            onUpdateAuxFilter(spec.kind, {
              filterType: spec.cutType,
              frequencyHz: spec.cutDefaultHz,
              gainDb: 0,
              qFactor: Q_DEFAULT,
            });
          }
        };

        return (
          <div
            key={spec.kind}
            className={`pass-filter-card ${spec.band.enabled ? spec.accentClass : ''}`}
          >
            <div className="pass-filter-head">
              <div>
                <div className="pass-filter-title">{title}</div>
                <div className="pass-filter-sub">{spec.subtitle}</div>
              </div>

              <div className="pass-filter-head-actions">
                <div className="shelf-mode-toggle" role="group" aria-label={`${spec.subtitle} mode`}>
                  <button
                    type="button"
                    className={`shelf-mode-btn ${!isCutMode ? 'shelf-mode-btn--active' : ''}`}
                    onClick={() => handleModeSwitch('shelf')}
                  >
                    Shelf
                  </button>
                  <button
                    type="button"
                    className={`shelf-mode-btn ${isCutMode ? 'shelf-mode-btn--active' : ''}`}
                    onClick={() => handleModeSwitch('cut')}
                  >
                    Cut
                  </button>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={spec.band.enabled}
                  aria-label={`Toggle ${title}`}
                  className={`mini-badge-btn ${spec.band.enabled ? 'mini-badge-btn--active' : ''}`}
                  onClick={() => onUpdateAuxFilter(spec.kind, { enabled: !spec.band.enabled })}
                >
                  {spec.band.enabled ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>

            <div className="pass-filter-controls">
              {!isCutMode && (
                <div className="inspector-field">
                  <div className="inspector-field-head">
                    <span>Gain</span>
                    <span className="mono">{AudioMath.formatDb(spec.band.gainDb)}</span>
                  </div>
                  <input
                    type="range"
                    min={GAIN_MIN}
                    max={GAIN_MAX}
                    step={0.5}
                    value={clampedGain}
                    aria-label={`${title} gain`}
                    aria-valuetext={AudioMath.formatDb(spec.band.gainDb)}
                    className={`eq-range ${
                      spec.band.enabled
                        ? spec.kind === 'low'
                          ? 'eq-range--master'
                          : 'eq-range--violet'
                        : 'eq-range--muted'
                    }`}
                    style={{ '--slider-progress': `${gainNorm * 100}%` } as CSSProperties}
                    onChange={(e) =>
                      onUpdateAuxFilter(spec.kind, {
                        gainDb: Number(e.target.value),
                        enabled: true,
                      })
                    }
                    onDoubleClick={() => onUpdateAuxFilter(spec.kind, { gainDb: 0 })}
                    title="Double-click to reset to 0.0 dB"
                  />
                </div>
              )}

              <div className="inspector-field">
                <div className="inspector-field-head">
                  <span>{isCutMode ? 'Cutoff' : 'Freq'}</span>
                  <span className="mono">{AudioMath.formatFrequency(spec.band.frequencyHz)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1000}
                  value={Math.round(freqNorm * 1000)}
                  aria-label={`${title} frequency`}
                  aria-valuetext={AudioMath.formatFrequency(spec.band.frequencyHz)}
                  className={`eq-range ${
                    spec.band.enabled
                      ? spec.kind === 'low'
                        ? 'eq-range--master'
                        : 'eq-range--violet'
                      : 'eq-range--muted'
                  }`}
                  style={{ '--slider-progress': `${freqNorm * 100}%` } as CSSProperties}
                  onChange={(e) => {
                    const nextHz = sliderNormToFreq(Number(e.target.value) / 1000, minHz, maxHz);
                    onUpdateAuxFilter(spec.kind, { frequencyHz: nextHz, enabled: true });
                  }}
                  onDoubleClick={() => onUpdateAuxFilter(spec.kind, { frequencyHz: defaultHz })}
                  title={`Double-click to reset to ${AudioMath.formatFrequency(defaultHz)}`}
                />
              </div>

              <div className="inspector-field">
                <div className="inspector-field-head">
                  <span>Slope</span>
                  <span className="mono">Q {clampedQ.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={qMin}
                  max={qMax}
                  step={0.05}
                  value={clampedQ}
                  aria-label={`${title} slope Q factor`}
                  aria-valuetext={`Q ${clampedQ.toFixed(2)}`}
                  className={`eq-range ${
                    spec.band.enabled
                      ? spec.kind === 'low'
                        ? 'eq-range--master'
                        : 'eq-range--violet'
                      : 'eq-range--muted'
                  }`}
                  style={{ '--slider-progress': `${qNorm * 100}%` } as CSSProperties}
                  onChange={(e) =>
                    onUpdateAuxFilter(spec.kind, { qFactor: Number(e.target.value), enabled: true })
                  }
                  onDoubleClick={() => onUpdateAuxFilter(spec.kind, { qFactor: Q_DEFAULT })}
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
