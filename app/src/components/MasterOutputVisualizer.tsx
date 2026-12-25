import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Activity, SlidersHorizontal, Volume2, VolumeX } from 'lucide-react';
import { OutputMeterMath } from '../core/dsp/OutputMeterMath';
import { AudioMath } from '../core/models/AudioMath';
import type { EpicenterDto, EqBandDto, MasterVolumeDto } from '../core/models/AudioTypes';
import type { RackModuleId } from '../core/models/SignalRackModel';
import { FinalOutputPlotPainter } from '../core/rendering/FinalOutputPlotPainter';
import type {
  LiveSpectrumController,
  SpectrumBadgeLabel,
} from '../core/services/LiveSpectrumController';

export interface MasterOutputVisualizerProps {
  readonly spectrumController: LiveSpectrumController;
  readonly bands: readonly EqBandDto[];
  readonly preampDb: number;
  readonly eqPeakBoostDb: number;
  readonly epicenter: EpicenterDto;
  readonly inputLevelerEnabled: boolean;
  readonly inputLevelerGainDb: number;
  readonly limiterEnabled: boolean;
  readonly limiterGainReductionDb: number;
  readonly bypass: boolean;
  readonly highlightedStage: RackModuleId | null;
  readonly masterVolume: MasterVolumeDto;
  readonly balance: number;
  readonly clipLatched: boolean;
  readonly onTripClip: () => void;
  readonly onResetClip: () => void;
  readonly onChangeMasterVolume: (level: number) => void;
  readonly onToggleMasterMute: (muted: boolean) => void;
  readonly onChangeBalance: (balance: number) => void;
}

/**
 * Unified 60 fps Master Output Visualizer ("Warm Studio Graphite & Brass"):
 * Always-on calibrated per-effect shadows with focus-dimming, clean inline stage
 * legend strip in the header, Stereo L/R dBFS Peak Meters, CLIP latch, and
 * compact inline Windows Master Volume + Stereo Balance controls.
 */
export function MasterOutputVisualizer({
  spectrumController,
  bands,
  preampDb,
  eqPeakBoostDb,
  epicenter,
  inputLevelerEnabled,
  inputLevelerGainDb,
  limiterEnabled,
  limiterGainReductionDb,
  bypass,
  highlightedStage,
  masterVolume,
  balance,
  clipLatched,
  onTripClip,
  onResetClip,
  onChangeMasterVolume,
  onToggleMasterMute,
  onChangeBalance,
}: MasterOutputVisualizerProps) {
  const [badgeLabel, setBadgeLabel] = useState<SpectrumBadgeLabel>(
    () => spectrumController.getSnapshot().badgeLabel,
  );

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
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const painter = new FinalOutputPlotPainter();
    let frameId = 0;
    let lastTextSync = 0;
    let lastBadge: SpectrumBadgeLabel | null = null;

    const animate = (now: number) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(260, Math.round(rect.width));
      const height = Math.max(128, Math.round(rect.height));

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
        if (snap.badgeLabel !== lastBadge) {
          lastBadge = snap.badgeLabel;
          setBadgeLabel(snap.badgeLabel);
        }
      }

      frameId = requestAnimationFrame(animate);
    };

    frameId = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frameId);
  }, [spectrumController]);

  const masterPct = Math.round(AudioMath.clamp(masterVolume.level, 0, 1) * 100);
  const balanceProgress = `${((balance + 1) / 2) * 100}%`;
  const grAbs = Math.abs(limiterGainReductionDb);
  const eqAnyEnabled = bands.some((b) => b.enabled);

  const sourceBadgeClass =
    badgeLabel === 'APO' || badgeLabel === 'DSP'
      ? 'source-badge source-badge--apo'
      : badgeLabel === 'WASAPI'
        ? 'source-badge source-badge--wasapi'
        : 'source-badge source-badge--demo';

  const legendItems: readonly {
    id: RackModuleId;
    accent: 'steel' | 'orange' | 'brass' | 'sage';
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
      aria-label="Master Output Visualizer, Stereo Meters, and Volume"
    >
      <div className="master-viz-header">
        <div className="master-viz-title-group">
          <span className="master-viz-title">
            <Activity size={13} aria-hidden="true" />
            <span>Master Output</span>
          </span>
          <span className={`${sourceBadgeClass} mono`}>
            <span className="source-dot" aria-hidden="true" />
            {badgeLabel}
          </span>
        </div>

        {/* Clean inline stage legend strip replacing floating canvas boxes */}
        <div className="stage-legend-strip mono" aria-label="Active signal stages">
          {legendItems.map((item) => {
            const isFocused = highlightedStage === item.id;
            return (
              <span
                key={item.id}
                className={`stage-legend-item ${
                  isFocused ? 'stage-legend-item--focused' : ''
                } ${!item.active ? 'stage-legend-item--off' : ''}`}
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

      {/* Integrated Stereo Peak Meter + Inline Master Volume & Balance Strip */}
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
    </section>
  );
}
