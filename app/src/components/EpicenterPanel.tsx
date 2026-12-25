import { useState, type CSSProperties } from 'react';
import { ChevronDown, ChevronUp, ShieldCheck, Waves } from 'lucide-react';
import { OutputMeterMath } from '../core/dsp/OutputMeterMath';
import { AudioMath } from '../core/models/AudioMath';
import type { EpicenterDto } from '../core/models/AudioTypes';
import { EpicenterModel } from '../core/models/EpicenterModel';

export interface EpicenterPanelProps {
  readonly epicenter: EpicenterDto;
  readonly levelerGrDb?: number;
  readonly embedded?: boolean;
  readonly onChange: (patch: Partial<EpicenterDto>) => void;
}

function getWideLabel(wide: number): string {
  if (wide < 0.85) return 'Tight';
  if (wide > 1.35) return 'Full';
  return 'Balanced';
}

/**
 * Hardware-styled Purist Epicenter Sub-Harmonic Bass Restorer panel.
 * Supports embedded rack-editor mode (always open, spacious layout, zero native tooltips).
 */
export function EpicenterPanel({
  epicenter,
  levelerGrDb = 0,
  embedded = false,
  onChange,
}: EpicenterPanelProps) {
  const [expanded, setExpanded] = useState<boolean>(embedded || epicenter.enabled);
  const isOpen = embedded || expanded;

  const handleTogglePower = () => {
    const nextEnabled = !epicenter.enabled;
    onChange({ enabled: nextEnabled });
    if (nextEnabled) {
      setExpanded(true);
    }
  };

  const levelerEnabled = epicenter.levelerEnabled ?? EpicenterModel.DEFAULTS.levelerEnabled;
  const outputCeilingDb = epicenter.outputCeilingDb ?? EpicenterModel.DEFAULTS.outputCeilingDb;

  const intensityPct = `${epicenter.intensity}%`;
  const sweepPct = `${
    ((epicenter.sweepHz - EpicenterModel.MIN_SWEEP_HZ) /
      (EpicenterModel.MAX_SWEEP_HZ - EpicenterModel.MIN_SWEEP_HZ)) *
    100
  }%`;
  const widePct = `${
    ((epicenter.wide - EpicenterModel.MIN_WIDE) /
      (EpicenterModel.MAX_WIDE - EpicenterModel.MIN_WIDE)) *
    100
  }%`;
  const pfmPct = `${
    ((epicenter.pfmSubsonicHz - EpicenterModel.MIN_PFM_HZ) /
      (EpicenterModel.MAX_PFM_HZ - EpicenterModel.MIN_PFM_HZ)) *
    100
  }%`;
  const ceilingPct = `${
    ((outputCeilingDb - EpicenterModel.MIN_CEILING_DB) /
      (EpicenterModel.MAX_CEILING_DB - EpicenterModel.MIN_CEILING_DB)) *
    100
  }%`;

  const detectorHz = Math.round(epicenter.sweepHz * 2);
  const inSweetSpot = epicenter.intensity >= 35 && epicenter.intensity <= 55;

  const grAbs = epicenter.enabled && levelerEnabled ? Math.abs(levelerGrDb) : 0;
  const grPercent = OutputMeterMath.gainReductionToPercent(grAbs);
  const isLevelingActive = grAbs >= 0.1;
  const formattedLvl = `Sub GR -${grAbs < 0.05 ? '0.0' : grAbs.toFixed(1)} dB`;

  return (
    <section
      className={`${embedded ? 'module-editor-panel' : 'hw-card epicenter-card bypass-dim'} ${
        epicenter.enabled ? 'epicenter-card--active' : ''
      }`}
      aria-label="Epicenter Sub-Harmonic Bass Restorer"
    >
      <div className="epicenter-header">
        {embedded ? (
          <div className="epicenter-title-static">
            <span
              className={`epicenter-led ${epicenter.enabled ? 'epicenter-led--on' : ''}`}
              aria-hidden="true"
            />
            <Waves size={14} className="epicenter-icon" aria-hidden="true" />
            <span className="epicenter-name">EPICENTER</span>
            <span className="epicenter-sub">Sub-Harmonic Bass Restorer</span>
          </div>
        ) : (
          <button
            type="button"
            className="epicenter-title-btn"
            aria-expanded={isOpen}
            aria-controls="epicenter-controls-body"
            onClick={() => setExpanded((prev) => !prev)}
          >
            <span
              className={`epicenter-led ${epicenter.enabled ? 'epicenter-led--on' : ''}`}
              aria-hidden="true"
            />
            <Waves size={14} className="epicenter-icon" aria-hidden="true" />
            <span className="epicenter-name">EPICENTER</span>
            <span className="epicenter-sub">Sub-Harmonic Bass</span>
            {isOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>
        )}

        <div className="control-actions">
          <span className={`value-pill mono ${epicenter.enabled ? 'value-pill--epicenter' : ''}`}>
            {Math.round(epicenter.sweepHz)} Hz · {epicenter.intensity}%
          </span>

          <button
            type="button"
            role="switch"
            aria-checked={epicenter.enabled}
            aria-label="Toggle Epicenter sub-harmonic bass restorer"
            className={`mini-badge-btn ${epicenter.enabled ? 'mini-badge-btn--epicenter' : ''}`}
            onClick={handleTogglePower}
          >
            {epicenter.enabled ? 'ON' : 'OFF'}
          </button>
        </div>
      </div>

      {isOpen && (
        <div id="epicenter-controls-body" className="epicenter-body">
          <div className="epicenter-grid">
            {/* 1. Intensity (0..100%) with 35-55% sweet-spot indicator */}
            <div className="epicenter-field">
              <div className="inspector-field-head">
                <span>
                  Intensity{' '}
                  {inSweetSpot && epicenter.enabled && (
                    <span className="sweet-spot-tag">Sweet Spot</span>
                  )}
                </span>
                <span className="mono">{epicenter.intensity}%</span>
              </div>
              <div className="epicenter-slider-wrap">
                <div className="sweet-spot-band" aria-hidden="true" />
                <input
                  type="range"
                  min={EpicenterModel.MIN_INTENSITY}
                  max={EpicenterModel.MAX_INTENSITY}
                  step={1}
                  value={epicenter.intensity}
                  aria-label="Epicenter intensity"
                  aria-valuetext={`${epicenter.intensity}%`}
                  className={`eq-range ${epicenter.enabled ? 'eq-range--boost' : 'eq-range--muted'}`}
                  style={{ '--slider-progress': intensityPct } as CSSProperties}
                  onChange={(e) => onChange({ intensity: Number(e.target.value), enabled: true })}
                  onDoubleClick={() => onChange({ intensity: EpicenterModel.DEFAULTS.intensity })}
                />
              </div>
            </div>

            {/* 2. Sweep (27..63 Hz) + Octave Detector Listening Band */}
            <div className="epicenter-field">
              <div className="inspector-field-head">
                <span>Sweep</span>
                <span className="mono">
                  {Math.round(epicenter.sweepHz)} Hz{' '}
                  <span className="epicenter-det">({detectorHz} Hz det)</span>
                </span>
              </div>
              <input
                type="range"
                min={EpicenterModel.MIN_SWEEP_HZ}
                max={EpicenterModel.MAX_SWEEP_HZ}
                step={1}
                value={epicenter.sweepHz}
                aria-label="Epicenter sweep frequency"
                aria-valuetext={`${Math.round(epicenter.sweepHz)} Hz target (${detectorHz} Hz detector)`}
                className={`eq-range ${epicenter.enabled ? 'eq-range--boost' : 'eq-range--muted'}`}
                style={{ '--slider-progress': sweepPct } as CSSProperties}
                onChange={(e) => onChange({ sweepHz: Number(e.target.value), enabled: true })}
                onDoubleClick={() => onChange({ sweepHz: EpicenterModel.DEFAULTS.sweepHz })}
              />
            </div>

            {/* 3. Wide (0.5..2.0) — Tight <-> Full */}
            <div className="epicenter-field">
              <div className="inspector-field-head">
                <span>Wide</span>
                <span className="mono">
                  {getWideLabel(epicenter.wide)} · {epicenter.wide.toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                min={EpicenterModel.MIN_WIDE}
                max={EpicenterModel.MAX_WIDE}
                step={0.05}
                value={epicenter.wide}
                aria-label="Epicenter wide bandwidth"
                aria-valuetext={`${getWideLabel(epicenter.wide)} (${epicenter.wide.toFixed(2)})`}
                className={`eq-range ${epicenter.enabled ? 'eq-range--boost' : 'eq-range--muted'}`}
                style={{ '--slider-progress': widePct } as CSSProperties}
                onChange={(e) => onChange({ wide: Number(e.target.value), enabled: true })}
                onDoubleClick={() => onChange({ wide: EpicenterModel.DEFAULTS.wide })}
              />
            </div>

            {/* 4. PFM Subsonic (20..40 Hz) — 24 dB/oct speaker protection */}
            <div className="epicenter-field">
              <div className="inspector-field-head">
                <span>PFM Subsonic (24 dB/oct)</span>
                <span className="mono">{Math.round(epicenter.pfmSubsonicHz)} Hz</span>
              </div>
              <input
                type="range"
                min={EpicenterModel.MIN_PFM_HZ}
                max={EpicenterModel.MAX_PFM_HZ}
                step={1}
                value={epicenter.pfmSubsonicHz}
                aria-label="PFM subsonic protection cutoff"
                aria-valuetext={`${Math.round(epicenter.pfmSubsonicHz)} Hz`}
                className={`eq-range ${epicenter.enabled ? 'eq-range--boost' : 'eq-range--muted'}`}
                style={{ '--slider-progress': pfmPct } as CSSProperties}
                onChange={(e) => onChange({ pfmSubsonicHz: Number(e.target.value), enabled: true })}
                onDoubleClick={() =>
                  onChange({ pfmSubsonicHz: EpicenterModel.DEFAULTS.pfmSubsonicHz })
                }
              />
            </div>
          </div>

          {/* 5. Output Ceiling & Live Sub-Bass GR Meter */}
          <div className="epicenter-leveler" role="region" aria-label="Epicenter Output Ceiling">
            <div className="epicenter-leveler-head">
              <div className="control-actions">
                <button
                  type="button"
                  role="switch"
                  aria-checked={levelerEnabled}
                  aria-label="Toggle Epicenter Auto-Leveler"
                  className={`mini-badge-btn ${
                    levelerEnabled
                      ? isLevelingActive
                        ? 'mini-badge-btn--amber'
                        : 'mini-badge-btn--active'
                      : ''
                  }`}
                  onClick={() => onChange({ levelerEnabled: !levelerEnabled })}
                >
                  <ShieldCheck size={11} aria-hidden="true" />
                  <span>Sub-Leveler {levelerEnabled ? 'ON' : 'OFF'}</span>
                </button>
                <span className="epicenter-leveler-label">Output Ceiling</span>
              </div>

              <span className="value-pill mono">{AudioMath.formatDb(outputCeilingDb)}</span>
            </div>

            <div className="preamp-slider-wrap">
              <span className="balance-end mono" aria-hidden="true">
                -12
              </span>
              <input
                type="range"
                min={EpicenterModel.MIN_CEILING_DB}
                max={EpicenterModel.MAX_CEILING_DB}
                step={0.5}
                value={outputCeilingDb}
                aria-label="Epicenter output ceiling"
                aria-valuetext={AudioMath.formatDb(outputCeilingDb)}
                className={`eq-range ${
                  epicenter.enabled && levelerEnabled ? 'eq-range--boost' : 'eq-range--muted'
                }`}
                style={{ '--slider-progress': ceilingPct } as CSSProperties}
                onChange={(e) =>
                  onChange({ outputCeilingDb: Number(e.target.value), levelerEnabled: true })
                }
                onDoubleClick={() =>
                  onChange({ outputCeilingDb: EpicenterModel.DEFAULTS.outputCeilingDb })
                }
              />
              <span className="balance-end mono" aria-hidden="true">
                0
              </span>
            </div>

            <div className="epicenter-leveler-gr">
              <div
                className="gr-meter-track"
                role="meter"
                aria-label="Epicenter sub-bass leveling reduction"
                aria-valuemin={-12}
                aria-valuemax={0}
                aria-valuenow={-grAbs}
              >
                <div className="gr-meter-fill" style={{ width: `${grPercent}%` }} />
              </div>
              <span className={`gr-badge mono ${isLevelingActive ? 'gr-badge--active' : ''}`}>
                {formattedLvl}
              </span>
            </div>
          </div>

          <div className="editor-micro-hint">
            Purist sweet spot 35%–55% · Double-click any slider to reset
          </div>
        </div>
      )}
    </section>
  );
}
