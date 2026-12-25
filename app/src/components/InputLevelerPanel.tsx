import { useState, type CSSProperties } from 'react';
import { Activity, ChevronDown, ChevronUp } from 'lucide-react';
import { OutputMeterMath } from '../core/dsp/OutputMeterMath';
import { AudioMath } from '../core/models/AudioMath';
import type { InputLevelerDto, LevelerSpeed } from '../core/models/AudioTypes';
import { InputLevelerModel } from '../core/models/InputLevelerModel';

export interface InputLevelerPanelProps {
  readonly inputLeveler: InputLevelerDto;
  readonly inputRmsDbfs?: number;
  readonly appliedGainDb?: number;
  readonly embedded?: boolean;
  readonly onChange: (patch: Partial<InputLevelerDto>) => void;
}

const SPEED_OPTIONS: readonly { value: LevelerSpeed; label: string }[] = [
  { value: 'gentle', label: 'Gentle' },
  { value: 'normal', label: 'Normal' },
  { value: 'fast', label: 'Fast' },
];

/**
 * Studio Input Auto-Leveler Analyzer displaying real-time Input RMS Loudness
 * with target marker tick, bidirectional gain bar (+ boost / - duck), and
 * Target Loudness, Max Boost, and Response Speed controls.
 */
export function InputLevelerPanel({
  inputLeveler,
  inputRmsDbfs = -60,
  appliedGainDb = 0,
  embedded = false,
  onChange,
}: InputLevelerPanelProps) {
  const [expanded, setExpanded] = useState<boolean>(embedded || inputLeveler.enabled);
  const isOpen = embedded || expanded;

  const handleTogglePower = () => {
    const nextEnabled = !inputLeveler.enabled;
    onChange({ enabled: nextEnabled });
    if (nextEnabled) {
      setExpanded(true);
    }
  };

  const liveGainDb = inputLeveler.enabled ? appliedGainDb : 0;
  const gainGeom = InputLevelerModel.computeGainBarGeometry(liveGainDb);
  const rmsMeterPct = OutputMeterMath.dbfsToMeterPercent(inputRmsDbfs);
  const targetMarkerPct = OutputMeterMath.dbfsToMeterPercent(inputLeveler.targetDbfs);

  const targetProgress = `${
    ((inputLeveler.targetDbfs - InputLevelerModel.MIN_TARGET_DBFS) /
      (InputLevelerModel.MAX_TARGET_DBFS - InputLevelerModel.MIN_TARGET_DBFS)) *
    100
  }%`;
  const maxBoostProgress = `${
    ((inputLeveler.maxBoostDb - InputLevelerModel.MIN_MAX_BOOST_DB) /
      (InputLevelerModel.MAX_MAX_BOOST_DB - InputLevelerModel.MIN_MAX_BOOST_DB)) *
    100
  }%`;

  const formattedIn =
    inputRmsDbfs <= -59.5 ? 'IN -∞ dBFS' : `IN ${inputRmsDbfs.toFixed(1)} dBFS`;
  const formattedGain = AudioMath.formatDb(liveGainDb);
  const gainPillClass =
    gainGeom.direction === 'boost'
      ? 'value-pill mono value-pill--leveler-boost'
      : gainGeom.direction === 'duck'
        ? 'value-pill mono value-pill--boost'
        : 'value-pill mono';

  return (
    <section
      className={`${embedded ? 'module-editor-panel' : 'hw-card leveler-card bypass-dim'} ${
        inputLeveler.enabled ? 'leveler-card--active' : ''
      }`}
      aria-label="Input Auto-Leveler Analyzer"
    >
      <div className="leveler-header">
        {embedded ? (
          <div className="epicenter-title-static">
            <span
              className={`leveler-led ${inputLeveler.enabled ? 'leveler-led--on' : ''}`}
              aria-hidden="true"
            />
            <Activity size={14} className="leveler-icon" aria-hidden="true" />
            <span className="epicenter-name">AUTO-LEVELER</span>
            <span className="epicenter-sub">Input Loudness Stabilizer</span>
          </div>
        ) : (
          <button
            type="button"
            className="epicenter-title-btn"
            aria-expanded={isOpen}
            aria-controls="input-leveler-body"
            onClick={() => setExpanded((prev) => !prev)}
          >
            <span
              className={`leveler-led ${inputLeveler.enabled ? 'leveler-led--on' : ''}`}
              aria-hidden="true"
            />
            <Activity size={14} className="leveler-icon" aria-hidden="true" />
            <span className="epicenter-name">AUTO-LEVELER</span>
            {isOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>
        )}

        <div className="control-actions">
          <span className="leveler-rms-pill mono">{formattedIn}</span>
          <span className={gainPillClass}>{formattedGain}</span>
          <button
            type="button"
            role="switch"
            aria-checked={inputLeveler.enabled}
            aria-label="Toggle Input Auto-Leveler"
            className={`mini-badge-btn ${inputLeveler.enabled ? 'mini-badge-btn--steel' : ''}`}
            onClick={handleTogglePower}
          >
            {inputLeveler.enabled ? 'ON' : 'OFF'}
          </button>
        </div>
      </div>

      {isOpen && (
        <div id="input-leveler-body" className="leveler-body">
          {/* 1. Live Input RMS Loudness Meter (-48 .. 0 dBFS) + Target Marker Tick */}
          <div className="leveler-meter-group">
            <div className="inspector-field-head">
              <span>Input Loudness (RMS)</span>
              <span className="mono">Target {inputLeveler.targetDbfs.toFixed(1)} dBFS</span>
            </div>
            <div
              className="leveler-rms-track"
              role="meter"
              aria-label="Input RMS loudness"
              aria-valuemin={-48}
              aria-valuemax={0}
              aria-valuenow={Math.max(-48, Math.min(0, inputRmsDbfs))}
            >
              <div className="leveler-rms-fill" style={{ width: `${rmsMeterPct}%` }} />
              <div
                className="leveler-target-tick"
                style={{ left: `${targetMarkerPct}%` }}
                aria-hidden="true"
              />
            </div>
          </div>

          {/* 2. Live Bidirectional Gain Meter (-12 dB .. 0 dB .. +14 dB) */}
          <div className="leveler-meter-group">
            <div className="inspector-field-head">
              <span>Applied Auto-Gain</span>
              <span className="mono">{formattedGain}</span>
            </div>
            <div className="leveler-gain-row">
              <span className="balance-end mono" aria-hidden="true">
                -12
              </span>
              <div
                className="leveler-gain-track"
                role="meter"
                aria-label="Applied auto-leveler gain"
                aria-valuemin={-12}
                aria-valuemax={14}
                aria-valuenow={liveGainDb}
              >
                <div
                  className="leveler-gain-zero"
                  style={{ left: `${gainGeom.zeroPercent}%` }}
                  aria-hidden="true"
                />
                {gainGeom.widthPercent > 0 && (
                  <div
                    className={`leveler-gain-fill ${
                      gainGeom.direction === 'boost'
                        ? 'leveler-gain-fill--boost'
                        : 'leveler-gain-fill--duck'
                    }`}
                    style={{
                      left: `${gainGeom.leftPercent}%`,
                      width: `${gainGeom.widthPercent}%`,
                    }}
                  />
                )}
              </div>
              <span className="balance-end mono" aria-hidden="true">
                +14
              </span>
            </div>
          </div>

          {/* 3. Target Loudness & Max Boost Sliders */}
          <div className="leveler-controls-grid">
            <div className="epicenter-field">
              <div className="inspector-field-head">
                <span>Target RMS</span>
                <span className="mono">{inputLeveler.targetDbfs.toFixed(1)} dBFS</span>
              </div>
              <input
                type="range"
                min={InputLevelerModel.MIN_TARGET_DBFS}
                max={InputLevelerModel.MAX_TARGET_DBFS}
                step={0.5}
                value={inputLeveler.targetDbfs}
                aria-label="Target loudness dBFS"
                aria-valuetext={`${inputLeveler.targetDbfs.toFixed(1)} dBFS`}
                className={`eq-range ${inputLeveler.enabled ? 'eq-range--master' : 'eq-range--muted'}`}
                style={{ '--slider-progress': targetProgress } as CSSProperties}
                onChange={(e) => onChange({ targetDbfs: Number(e.target.value), enabled: true })}
                onDoubleClick={() =>
                  onChange({ targetDbfs: InputLevelerModel.DEFAULTS.targetDbfs })
                }
              />
            </div>

            <div className="epicenter-field">
              <div className="inspector-field-head">
                <span>Max Boost</span>
                <span className="mono">+{inputLeveler.maxBoostDb.toFixed(1)} dB</span>
              </div>
              <input
                type="range"
                min={InputLevelerModel.MIN_MAX_BOOST_DB}
                max={InputLevelerModel.MAX_MAX_BOOST_DB}
                step={0.5}
                value={inputLeveler.maxBoostDb}
                aria-label="Maximum auto-leveler boost"
                aria-valuetext={`+${inputLeveler.maxBoostDb.toFixed(1)} dB`}
                className={`eq-range ${inputLeveler.enabled ? 'eq-range--master' : 'eq-range--muted'}`}
                style={{ '--slider-progress': maxBoostProgress } as CSSProperties}
                onChange={(e) => onChange({ maxBoostDb: Number(e.target.value), enabled: true })}
                onDoubleClick={() =>
                  onChange({ maxBoostDb: InputLevelerModel.DEFAULTS.maxBoostDb })
                }
              />
            </div>
          </div>

          {/* 4. Response Speed Segmented Control */}
          <div className="leveler-speed-row">
            <span className="epicenter-leveler-label">Response Speed</span>
            <div className="channel-segment" role="group" aria-label="Auto-leveler response speed">
              {SPEED_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`channel-btn ${
                    inputLeveler.speed === opt.value ? 'channel-btn--active' : ''
                  }`}
                  onClick={() => onChange({ speed: opt.value, enabled: true })}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="editor-micro-hint">
            Normalizes quiet tracks before Epicenter &amp; EQ · Double-click slider to reset
          </div>
        </div>
      )}
    </section>
  );
}
