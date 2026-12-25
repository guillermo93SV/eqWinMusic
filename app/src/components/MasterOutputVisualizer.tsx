import { useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  Activity,
  Ear,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { OutputMeterMath } from '../core/dsp/OutputMeterMath';
import { AudioMath } from '../core/models/AudioMath';
import type {
  AutoLoudnessDto,
  EpicenterDto,
  EqBandDto,
  MasterVolumeDto,
  StereoStageDto,
} from '../core/models/AudioTypes';
import { AutoLoudnessModel } from '../core/models/AutoLoudnessModel';
import type { SignalStageId } from '../core/models/SignalRackModel';
import { FinalOutputPlotPainter } from '../core/rendering/FinalOutputPlotPainter';
import type { LiveSpectrumController } from '../core/services/LiveSpectrumController';

export interface MasterOutputVisualizerProps {
  readonly spectrumController: LiveSpectrumController;
  readonly bands: readonly EqBandDto[];
  readonly preampDb: number;
  readonly suggestedPreampDb: number;
  readonly eqPeakBoostDb: number;
  readonly epicenter: EpicenterDto;
  readonly stereoStage: StereoStageDto;
  readonly autoLoudness: AutoLoudnessDto;
  readonly inputLevelerEnabled: boolean;
  readonly inputLevelerGainDb: number;
  readonly limiterEnabled: boolean;
  readonly limiterCeilingDb: number;
  readonly limiterGainReductionDb: number;
  readonly engineActive: boolean;
  readonly bypass: boolean;
  readonly highlightedStage: SignalStageId | null;
  readonly masterVolume: MasterVolumeDto;
  readonly balance: number;
  readonly clipLatched: boolean;
  readonly onHoverStage: (stage: SignalStageId | null) => void;
  readonly onTripClip: () => void;
  readonly onResetClip: () => void;
  readonly onChangeMasterVolume: (level: number) => void;
  readonly onToggleMasterMute: (muted: boolean) => void;
  readonly onChangeBalance: (balance: number) => void;
  readonly onChangePreampDb: (preampDb: number) => void;
  readonly onToggleLimiter: () => void;
  readonly onChangeLimiterCeilingDb: (ceilingDb: number) => void;
  readonly onApplyAutoPreamp: () => void;
  readonly onChangeAutoLoudness: (patch: Partial<AutoLoudnessDto>) => void;
}

const PREAMP_MIN = -18;
const PREAMP_MAX = 12;
const LIMITER_CEILING_MIN = -12;
const LIMITER_CEILING_MAX = -0.2;

/**
 * Unified 60 fps Master Output Stage ("Warm Studio Graphite & Brass"):
 * Consolidates all output-stage telemetry and controls in one non-duplicated card:
 * FFT + per-effect shadowed frequency curve, Stereo L/R dBFS Peak Meters + CLIP guard,
 * Windows Master Volume + Stereo Balance, and Master Limiter + Output Headroom Gain.
 */
export function MasterOutputVisualizer({
  spectrumController,
  bands,
  preampDb,
  suggestedPreampDb,
  eqPeakBoostDb,
  epicenter,
  stereoStage,
  autoLoudness,
  inputLevelerEnabled,
  inputLevelerGainDb,
  limiterEnabled,
  limiterCeilingDb,
  limiterGainReductionDb,
  engineActive,
  bypass,
  highlightedStage,
  masterVolume,
  balance,
  clipLatched,
  onHoverStage,
  onTripClip,
  onResetClip,
  onChangeMasterVolume,
  onToggleMasterMute,
  onChangeBalance,
  onChangePreampDb,
  onToggleLimiter,
  onChangeLimiterCeilingDb,
  onApplyAutoPreamp,
  onChangeAutoLoudness,
}: MasterOutputVisualizerProps) {
  const [, setReadyTick] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const leftFillRef = useRef<HTMLDivElement | null>(null);
  const rightFillRef = useRef<HTMLDivElement | null>(null);
  const leftHoldRef = useRef<HTMLDivElement | null>(null);
  const rightHoldRef = useRef<HTMLDivElement | null>(null);
  const peakReadoutRef = useRef<HTMLSpanElement | null>(null);

  const stateRef = useRef({
    bands,
    preampDb,
    epicenter,
    inputLevelerEnabled,
    inputLevelerGainDb,
    limiterEnabled,
    limiterGainReductionDb,
    bypass,
    highlightedStage,
    clipLatched,
    onTripClip,
  });
  stateRef.current = {
    bands,
    preampDb,
    epicenter,
    inputLevelerEnabled,
    inputLevelerGainDb,
    limiterEnabled,
    limiterGainReductionDb,
    bypass,
    highlightedStage,
    clipLatched,
    onTripClip,
  };

  useEffect(() => {
    setReadyTick((t) => t + 1);
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const painter = new FinalOutputPlotPainter();
    let frameId = 0;
    let lastTextSync = 0;

    const animate = (now: number) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(260, Math.round(rect.width));
      const height = Math.max(104, Math.round(rect.height));

      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      painter.setSize(width, height);

      const cur = stateRef.current;
      const snap = spectrumController.tickAt(now, cur.bands, cur.bypass);

      painter.render(ctx, {
        bands: cur.bands,
        preampDb: cur.preampDb,
        epicenter: cur.epicenter,
        bypass: cur.bypass,
        spectrumBins: snap.bins,
        highlightedStage: cur.highlightedStage,
        inputLevelerEnabled: cur.inputLevelerEnabled,
        inputLevelerGainDb: cur.inputLevelerGainDb,
        limiterEnabled: cur.limiterEnabled,
        limiterGainReductionDb: cur.limiterGainReductionDb,
        showStagePillOnCanvas: false,
      });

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
      if (OutputMeterMath.isClippingDbfs(maxDb) && !cur.clipLatched) {
        cur.onTripClip();
      }

      if (now - lastTextSync >= 80) {
        lastTextSync = now;
        if (peakReadoutRef.current) {
          peakReadoutRef.current.textContent = OutputMeterMath.formatDbfs(maxDb);
        }
      }

      frameId = requestAnimationFrame(animate);
    };

    frameId = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frameId);
  }, [spectrumController]);

  const masterPct = Math.round(AudioMath.clamp(masterVolume.level, 0, 1) * 100);
  const balanceProgress = `${((balance + 1) / 2) * 100}%`;
  const eqAnyEnabled = bands.some((b) => b.enabled);

  const clampedPreamp = AudioMath.clamp(preampDb, PREAMP_MIN, PREAMP_MAX);
  const isPreampBoosting = clampedPreamp > 0.1;
  const preampProgress = `${((clampedPreamp - PREAMP_MIN) / (PREAMP_MAX - PREAMP_MIN)) * 100}%`;
  const showAutoHeadroom =
    suggestedPreampDb < -0.2 && Math.abs(preampDb - suggestedPreampDb) > 0.3;

  const grAbs = Math.abs(limiterGainReductionDb);
  const clampedCeiling = AudioMath.clamp(limiterCeilingDb, LIMITER_CEILING_MIN, LIMITER_CEILING_MAX);
  const ceilingProgress = `${
    ((clampedCeiling - LIMITER_CEILING_MIN) / (LIMITER_CEILING_MAX - LIMITER_CEILING_MIN)) * 100
  }%`;
  const isLimitingActive = engineActive && limiterEnabled && grAbs >= 0.1;
  const formattedGr = `GR -${grAbs < 0.05 ? '0.0' : grAbs.toFixed(1)} dB`;

  const loudnessBoosts = AutoLoudnessModel.computeBoostsDb(
    !bypass && autoLoudness.enabled,
    autoLoudness.strength,
    masterVolume.level,
  );
  const loudnessPreset = AutoLoudnessModel.getStrengthPreset(autoLoudness.strength);
  const loudnessActiveBoost = loudnessBoosts.bassDb >= 0.1;

  const legendItems: readonly {
    id: SignalStageId;
    accent: 'steel' | 'orange' | 'brass' | 'rose' | 'sage';
    active: boolean;
    text: string;
  }[] = [
    {
      id: 'leveler',
      accent: 'steel',
      active: !bypass && inputLevelerEnabled,
      text: inputLevelerEnabled ? `LVL ${AudioMath.formatDb(inputLevelerGainDb)}` : 'LVL OFF',
    },
    {
      id: 'epicenter',
      accent: 'orange',
      active: !bypass && epicenter.enabled,
      text: epicenter.enabled ? `EPI ${Math.round(epicenter.sweepHz)} Hz` : 'EPI OFF',
    },
    {
      id: 'eq',
      accent: 'brass',
      active: !bypass && eqAnyEnabled,
      text: !eqAnyEnabled
        ? 'EQ OFF'
        : eqPeakBoostDb >= 0.15
          ? `EQ +${eqPeakBoostDb.toFixed(1)} dB`
          : 'EQ 0.0 dB',
    },
    {
      id: 'stereo',
      accent: 'rose',
      active: !bypass && stereoStage.enabled,
      text: stereoStage.enabled ? `ST ${Math.round(stereoStage.width * 100)}%` : 'ST OFF',
    },
    {
      id: 'output',
      accent: 'sage',
      active: !bypass && limiterEnabled,
      text: limiterEnabled
        ? `LIM -${grAbs < 0.05 ? '0.0' : grAbs.toFixed(1)} dB`
        : 'LIM OFF',
    },
  ];

  return (
    <section
      className="hw-card master-visualizer bypass-dim"
      aria-label="Master Output Visualizer, Stereo Meters, Volume, and Master Limiter"
    >
      <div className="master-viz-header">
        <span className="master-viz-title">
          <Activity size={13} aria-hidden="true" />
          <span>Master Output</span>
        </span>

        {/* Clean inline interactive stage legend strip */}
        <div className="stage-legend-strip mono" aria-label="Active signal stages">
          {legendItems.map((item) => {
            const isFocused = highlightedStage === item.id;
            return (
              <span
                key={item.id}
                className={`stage-legend-item ${
                  isFocused ? 'stage-legend-item--focused' : ''
                } ${!item.active ? 'stage-legend-item--off' : ''}`}
                onMouseEnter={() => onHoverStage(item.id)}
                onMouseLeave={() => onHoverStage(null)}
              >
                <span
                  className={`stage-legend-dot stage-legend-dot--${item.accent}`}
                  aria-hidden="true"
                />
                <span>{item.text}</span>
              </span>
            );
          })}
        </div>
      </div>

      {/* Unified Single High-Res Master Spectrum & Response Canvas */}
      <div className="canvas-frame master-canvas-frame">
        <canvas
          ref={canvasRef}
          className="eq-canvas eq-canvas--unified"
          aria-label="Unified master FFT spectrum and net output frequency curve"
        />
      </div>

      {/* Row 1: Stereo Peak Meter + Inline Master Volume & Balance */}
      <div className="master-utility-strip">
        <div className="master-meter-cluster" aria-label="Stereo Output Peak Meter">
          <div className="master-meter-lanes">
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
          </div>

          <div className="master-meter-readouts">
            <span ref={peakReadoutRef} className="output-dbfs-readout mono">
              -∞ dBFS
            </span>
            <button
              type="button"
              className={`clip-led ${clipLatched ? 'clip-led--tripped' : ''}`}
              aria-label={clipLatched ? 'Clear clipping indicator' : 'Output clip guard clear'}
              onClick={onResetClip}
            >
              CLIP
            </button>
          </div>
        </div>

        <div className="master-inline-controls">
          <div className="inline-control-cell">
            <button
              type="button"
              className={`icon-btn icon-btn--sm ${masterVolume.muted ? 'icon-btn--danger' : ''}`}
              aria-label={masterVolume.muted ? 'Unmute master volume' : 'Mute master volume'}
              onClick={() => onToggleMasterMute(!masterVolume.muted)}
            >
              {masterVolume.muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
            </button>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={masterPct}
              aria-label="Windows master volume"
              aria-valuetext={masterVolume.muted ? 'Muted' : `${masterPct}%`}
              className={`eq-range eq-range--master ${masterVolume.muted ? 'eq-range--muted' : ''}`}
              style={{ '--slider-progress': `${masterPct}%` } as CSSProperties}
              onChange={(e) => onChangeMasterVolume(Number(e.target.value) / 100)}
            />
            <span
              className={`value-pill mono inline-pill ${
                masterVolume.muted ? 'value-pill--danger' : ''
              }`}
            >
              {masterVolume.muted ? 'MUTE' : `${masterPct}%`}
            </span>
          </div>

          <div className="inline-control-cell inline-control-cell--balance">
            <SlidersHorizontal size={12} className="inline-balance-icon" aria-hidden="true" />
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
              className="eq-range"
              style={{ '--slider-progress': balanceProgress } as CSSProperties}
              onChange={(e) => onChangeBalance(Number(e.target.value) / 100)}
              onDoubleClick={() => onChangeBalance(0)}
            />
            <span className="balance-end" aria-hidden="true">
              R
            </span>
            <span className="value-pill mono inline-pill">{AudioMath.formatBalance(balance)}</span>
          </div>
        </div>
      </div>

      {/* Row 2: Integrated Master Limiter & Output Headroom Gain */}
      <div
        className="master-limiter-strip"
        role="region"
        aria-label="Master Limiter and Output Gain"
        onMouseEnter={() => onHoverStage('output')}
        onMouseLeave={() => onHoverStage(null)}
      >
        <div className="master-limiter-cell">
          <button
            type="button"
            role="switch"
            aria-checked={limiterEnabled}
            aria-label="Toggle master anti-clipping limiter"
            className={`mini-badge-btn ${
              limiterEnabled
                ? isLimitingActive
                  ? 'mini-badge-btn--amber'
                  : 'mini-badge-btn--sage'
                : ''
            }`}
            onClick={onToggleLimiter}
          >
            <ShieldCheck size={11} aria-hidden="true" />
            <span>Limiter {limiterEnabled ? 'ON' : 'OFF'}</span>
          </button>

          <input
            type="range"
            min={LIMITER_CEILING_MIN}
            max={LIMITER_CEILING_MAX}
            step={0.1}
            value={clampedCeiling}
            aria-label="Master limiter output ceiling in dBFS"
            aria-valuetext={`${clampedCeiling.toFixed(1)} dB`}
            className={`eq-range ${limiterEnabled ? '' : 'eq-range--muted'}`}
            style={{ '--slider-progress': ceilingProgress } as CSSProperties}
            onChange={(e) => onChangeLimiterCeilingDb(Number(e.target.value))}
            onDoubleClick={() => onChangeLimiterCeilingDb(-0.2)}
          />

          <span className="value-pill mono inline-pill">{clampedCeiling.toFixed(1)} dB</span>

          <span className={`gr-badge mono ${isLimitingActive ? 'gr-badge--active' : ''}`}>
            {formattedGr}
          </span>
        </div>

        <div className="master-loudness-cell">
          <button
            type="button"
            role="switch"
            aria-checked={autoLoudness.enabled}
            aria-label="Toggle Fletcher-Munson Auto-Loudness compensation"
            className={`mini-badge-btn ${autoLoudness.enabled ? 'mini-badge-btn--active' : ''}`}
            onClick={() => onChangeAutoLoudness({ enabled: !autoLoudness.enabled })}
          >
            <Ear size={11} aria-hidden="true" />
            <span>
              {autoLoudness.enabled && loudnessActiveBoost
                ? `Loudness +${loudnessBoosts.bassDb.toFixed(1)} dB`
                : 'Loudness'}
            </span>
          </button>

          {autoLoudness.enabled && (
            <button
              type="button"
              className="mini-badge-btn loudness-depth-btn mono"
              aria-label={`Cycle auto-loudness depth, currently ${loudnessPreset.label}`}
              onClick={() =>
                onChangeAutoLoudness({
                  strength: AutoLoudnessModel.cycleStrength(autoLoudness.strength),
                })
              }
            >
              {loudnessPreset.label}
            </button>
          )}
        </div>

        <div className="master-gain-cell">
          <span className="master-gain-label">Out Gain</span>
          <input
            type="range"
            min={PREAMP_MIN}
            max={PREAMP_MAX}
            step={0.5}
            value={clampedPreamp}
            aria-label="Output gain headroom in dB"
            aria-valuetext={AudioMath.formatDb(clampedPreamp)}
            className={`eq-range ${isPreampBoosting ? 'eq-range--boost' : ''}`}
            style={{ '--slider-progress': preampProgress } as CSSProperties}
            onChange={(e) => onChangePreampDb(Number(e.target.value))}
            onDoubleClick={() => onChangePreampDb(0)}
          />
          {showAutoHeadroom && (
            <button
              type="button"
              className="mini-badge-btn mini-badge-btn--auto"
              aria-label={`Apply suggested auto headroom ${AudioMath.formatDb(suggestedPreampDb)}`}
              onClick={onApplyAutoPreamp}
            >
              <Sparkles size={10} aria-hidden="true" />
              <span>Auto {AudioMath.formatDb(suggestedPreampDb)}</span>
            </button>
          )}
          <span
            className={`value-pill mono inline-pill ${isPreampBoosting ? 'value-pill--boost' : ''}`}
          >
            {AudioMath.formatDb(clampedPreamp)}
          </span>
        </div>
      </div>
    </section>
  );
}
