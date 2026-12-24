import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Gauge, ShieldCheck, Sparkles } from 'lucide-react';
import { OutputMeterMath } from '../core/dsp/OutputMeterMath';
import { AudioMath } from '../core/models/AudioMath';
import type { EpicenterDto, EqBandDto, InputLevelerDto } from '../core/models/AudioTypes';
import type { LiveSpectrumController } from '../core/services/LiveSpectrumController';
import { FinalOutputVisualizer } from './FinalOutputVisualizer';

export interface OutputStagePanelProps {
  readonly spectrumController: LiveSpectrumController;
  readonly bands: readonly EqBandDto[];
  readonly epicenter: EpicenterDto;
  readonly inputLeveler: InputLevelerDto;
  readonly inputLevelerGainDb: number;
  readonly epicenterGrDb?: number;
  readonly bypass: boolean;
  readonly preampDb: number;
  readonly suggestedPreampDb: number;
  readonly limiterEnabled: boolean;
  readonly limiterGainReductionDb: number;
  readonly engineActive: boolean;
  readonly onChangePreampDb: (preampDb: number) => void;
  readonly onToggleLimiter: () => void;
  readonly onApplyAutoPreamp: () => void;
}

const PREAMP_MIN = -18;
const PREAMP_MAX = 12;

/**
 * Studio-grade Output & Saturation Control card featuring 60 fps stereo dBFS meters,
 * peak-hold needles, clickable CLIP latch, Output Gain / Preamp dB slider with EQ peak
 * headroom advisor, and a reverse-filling Limiter Gain Reduction (GR) meter bar.
 */
export function OutputStagePanel({
  spectrumController,
  bands,
  epicenter,
  inputLeveler,
  inputLevelerGainDb,
  bypass,
  preampDb,
  suggestedPreampDb,
  limiterEnabled,
  limiterGainReductionDb,
  engineActive,
  onChangePreampDb,
  onToggleLimiter,
  onApplyAutoPreamp,
}: OutputStagePanelProps) {
  const [clipLatched, setClipLatched] = useState(false);

  const leftFillRef = useRef<HTMLDivElement | null>(null);
  const rightFillRef = useRef<HTMLDivElement | null>(null);
  const leftHoldRef = useRef<HTMLDivElement | null>(null);
  const rightHoldRef = useRef<HTMLDivElement | null>(null);
  const peakReadoutRef = useRef<HTMLSpanElement | null>(null);

  const bandsRef = useRef(bands);
  const bypassRef = useRef(bypass);
  const clipRef = useRef(clipLatched);
  bandsRef.current = bands;
  bypassRef.current = bypass;
  clipRef.current = clipLatched;

  useEffect(() => {
    let frameId = 0;
    let lastTextSync = 0;

    const animate = (now: number) => {
      const snap = spectrumController.tickAt(now, bandsRef.current, bypassRef.current);

      const leftDb = OutputMeterMath.linearPeakToDbfs(snap.peakLeft);
      const rightDb = OutputMeterMath.linearPeakToDbfs(snap.peakRight);
      const holdLeftDb = OutputMeterMath.linearPeakToDbfs(snap.peakHoldLeft);
      const holdRightDb = OutputMeterMath.linearPeakToDbfs(snap.peakHoldRight);

      const leftPct = OutputMeterMath.dbfsToMeterPercent(leftDb);
      const rightPct = OutputMeterMath.dbfsToMeterPercent(rightDb);
      const holdLeftPct = OutputMeterMath.dbfsToMeterPercent(holdLeftDb);
      const holdRightPct = OutputMeterMath.dbfsToMeterPercent(holdRightDb);

      if (leftFillRef.current) leftFillRef.current.style.width = `${leftPct}%`;
      if (rightFillRef.current) rightFillRef.current.style.width = `${rightPct}%`;

      if (leftHoldRef.current) {
        leftHoldRef.current.style.left = `${holdLeftPct}%`;
        leftHoldRef.current.style.opacity = holdLeftPct > 1 ? '1' : '0';
      }
      if (rightHoldRef.current) {
        rightHoldRef.current.style.left = `${holdRightPct}%`;
        rightHoldRef.current.style.opacity = holdRightPct > 1 ? '1' : '0';
      }

      const maxDb = Math.max(leftDb, rightDb);
      if (OutputMeterMath.isClippingDbfs(maxDb) && !clipRef.current) {
        clipRef.current = true;
        setClipLatched(true);
      }

      if (peakReadoutRef.current && now - lastTextSync >= 75) {
        lastTextSync = now;
        peakReadoutRef.current.textContent = OutputMeterMath.formatDbfs(maxDb);
      }

      frameId = requestAnimationFrame(animate);
    };

    frameId = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frameId);
  }, [spectrumController]);

  const clampedPreamp = AudioMath.clamp(preampDb, PREAMP_MIN, PREAMP_MAX);
  const isBoosting = clampedPreamp > 0.1;
  const preampProgress = `${((clampedPreamp - PREAMP_MIN) / (PREAMP_MAX - PREAMP_MIN)) * 100}%`;
  const eqPeakBoostDb = Math.abs(suggestedPreampDb);
  const showAutoHeadroom = suggestedPreampDb < -0.2 && Math.abs(preampDb - suggestedPreampDb) > 0.3;

  const grAbs = Math.abs(limiterGainReductionDb);
  const grPercent =
    engineActive && limiterEnabled
      ? OutputMeterMath.gainReductionToPercent(limiterGainReductionDb)
      : 0;
  const isLimitingActive = engineActive && limiterEnabled && grAbs >= 0.1;
  const formattedGr = `GR -${grAbs < 0.05 ? '0.0' : grAbs.toFixed(1)} dB`;

  return (
    <section
      className="hw-card output-stage bypass-dim"
      aria-label="Output Headroom, dBFS Meters, and Anti-Clipping Limiter"
    >
      {/* Header: Title + Live dBFS Readout + Clickable CLIP Latch */}
      <div className="output-stage-head">
        <span className="control-label">
          <Gauge size={14} aria-hidden="true" />
          <span>Output &amp; Headroom</span>
        </span>

        <div className="control-actions">
          <span ref={peakReadoutRef} className="output-dbfs-readout mono">
            -∞ dBFS
          </span>
          <button
            type="button"
            className={`clip-led ${clipLatched ? 'clip-led--tripped' : ''}`}
            onClick={() => setClipLatched(false)}
            title={
              clipLatched
                ? 'Peak reached ≥ -0.4 dBFS — click to clear CLIP indicator'
                : 'Output peak safe (< -0.4 dBFS)'
            }
            aria-label={clipLatched ? 'Clear clipping indicator' : 'Clipping indicator clear'}
          >
            CLIP
          </button>
        </div>
      </div>

      {/* Dual Stereo dBFS Output Meters (-48 .. 0 dBFS) */}
      <div className="dbfs-meter-block" aria-label="Stereo dBFS Output Meters">
        <div className="dbfs-lane">
          <span className="dbfs-ch mono">L</span>
          <div className="dbfs-track">
            <div ref={leftFillRef} className="dbfs-fill" style={{ width: '0%' }} />
            <div ref={leftHoldRef} className="dbfs-hold" style={{ left: '0%', opacity: 0 }} />
          </div>
        </div>

        <div className="dbfs-lane">
          <span className="dbfs-ch mono">R</span>
          <div className="dbfs-track">
            <div ref={rightFillRef} className="dbfs-fill" style={{ width: '0%' }} />
            <div ref={rightHoldRef} className="dbfs-hold" style={{ left: '0%', opacity: 0 }} />
          </div>
        </div>

        <div className="dbfs-scale mono" aria-hidden="true">
          {OutputMeterMath.SCALE_TICKS_DB.map((tick) => {
            const pct = OutputMeterMath.dbfsToMeterPercent(tick);
            const alignClass =
              tick === -48
                ? 'dbfs-tick--start'
                : tick === 0
                  ? 'dbfs-tick--end'
                  : 'dbfs-tick--mid';
            return (
              <span
                key={tick}
                className={`dbfs-tick ${alignClass}`}
                style={{ left: `${pct}%` }}
              >
                {tick === 0 ? '0' : tick}
              </span>
            );
          })}
        </div>
      </div>

      {/* Output Gain / Preamp Slider (-18 dB .. +12 dB) + Headroom Advisor */}
      <div className="control-row">
        <div className="control-row-header">
          <label htmlFor="output-preamp-slider" className="control-label">
            <span>Output Gain</span>
            {eqPeakBoostDb > 0.2 && (
              <span className="eq-peak-chip mono" title="Maximum EQ boost across 20 Hz – 20 kHz">
                EQ Peak +{eqPeakBoostDb.toFixed(1)} dB
              </span>
            )}
          </label>

          <div className="control-actions">
            {showAutoHeadroom && (
              <button
                type="button"
                className="mini-badge-btn"
                title={`Apply ${AudioMath.formatDb(suggestedPreampDb)} headroom before the limiter`}
                onClick={onApplyAutoPreamp}
              >
                <Sparkles size={11} aria-hidden="true" />
                <span>Auto {AudioMath.formatDb(suggestedPreampDb)}</span>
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

      {/* Dedicated Reverse-Filling Limiter Gain Reduction (GR) Row */}
      <div className="limiter-gr-row">
        <button
          type="button"
          role="switch"
          aria-checked={limiterEnabled}
          className={`mini-badge-btn ${
            limiterEnabled
              ? isLimitingActive
                ? 'mini-badge-btn--amber'
                : 'mini-badge-btn--active'
              : ''
          }`}
          title="Anti-Distortion Soft Limiter"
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

      {/* Master Final Output Net Cascade Visualizer */}
      <FinalOutputVisualizer
        spectrumController={spectrumController}
        bands={bands}
        preampDb={preampDb}
        epicenter={epicenter}
        inputLeveler={inputLeveler}
        inputLevelerGainDb={inputLevelerGainDb}
        limiterEnabled={limiterEnabled}
        limiterGainReductionDb={limiterGainReductionDb}
        engineActive={engineActive}
        bypass={bypass}
      />
    </section>
  );
}
