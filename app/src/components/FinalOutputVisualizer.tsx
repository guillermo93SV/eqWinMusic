import { Fragment, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Layers } from 'lucide-react';
import { AudioMath } from '../core/models/AudioMath';
import type { EpicenterDto, EqBandDto, InputLevelerDto } from '../core/models/AudioTypes';
import { FinalOutputPlotPainter } from '../core/rendering/FinalOutputPlotPainter';
import type { LiveSpectrumController } from '../core/services/LiveSpectrumController';

export interface FinalOutputVisualizerProps {
  readonly spectrumController: LiveSpectrumController;
  readonly bands: readonly EqBandDto[];
  readonly preampDb: number;
  readonly epicenter: EpicenterDto;
  readonly inputLeveler: InputLevelerDto;
  readonly inputLevelerGainDb: number;
  readonly limiterEnabled: boolean;
  readonly limiterGainReductionDb: number;
  readonly engineActive: boolean;
  readonly bypass: boolean;
}

interface ChainStageBadge {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
  readonly tone: 'off' | 'cyan' | 'orange' | 'amber' | 'sky';
}

/**
 * Studio Master Final Output Visualizer showing the live signal-chain cascade
 * and a 60 fps canvas combining Auto-Leveler, Epicenter, Output Gain, EQ+Shelves,
 * PFM Subsonic, and post-DSP spectrum.
 */
export function FinalOutputVisualizer({
  spectrumController,
  bands,
  preampDb,
  epicenter,
  inputLeveler,
  inputLevelerGainDb,
  limiterEnabled,
  limiterGainReductionDb,
  engineActive,
  bypass,
}: FinalOutputVisualizerProps) {
  const [expanded, setExpanded] = useState(true);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const stateRef = useRef({ bands, preampDb, epicenter, bypass });
  stateRef.current = { bands, preampDb, epicenter, bypass };

  useEffect(() => {
    if (!expanded) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const painter = new FinalOutputPlotPainter();
    let frameId = 0;

    const draw = (now: number) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(240, Math.round(rect.width));
      const height = Math.max(96, Math.round(rect.height));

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
      });

      frameId = requestAnimationFrame(draw);
    };

    frameId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frameId);
  }, [expanded, spectrumController]);

  const eqActive =
    !bypass &&
    bands.some(
      (b) =>
        b.enabled &&
        (Math.abs(b.gainDb) >= 0.1 || b.filterType === 'highPass' || b.filterType === 'lowPass'),
    );
  const gainActive = !bypass && Math.abs(preampDb) >= 0.1;
  const grAbs = Math.abs(limiterGainReductionDb);
  const limitingNow = !bypass && engineActive && limiterEnabled && grAbs >= 0.1;

  const stages: readonly ChainStageBadge[] = [
    {
      id: 'leveler',
      label: 'LEVELER',
      detail: inputLeveler.enabled ? AudioMath.formatDb(inputLevelerGainDb, 1).replace(' dB', '') : undefined,
      tone: !bypass && inputLeveler.enabled ? 'cyan' : 'off',
    },
    {
      id: 'epicenter',
      label: 'EPICENTER',
      detail: epicenter.enabled ? `${Math.round(epicenter.sweepHz)}Hz` : undefined,
      tone: !bypass && epicenter.enabled ? 'orange' : 'off',
    },
    {
      id: 'gain',
      label: 'GAIN',
      detail: gainActive ? `${preampDb > 0 ? '+' : ''}${preampDb.toFixed(1)}` : undefined,
      tone: gainActive ? (preampDb > 0 ? 'amber' : 'sky') : 'off',
    },
    {
      id: 'eq',
      label: 'EQ+SHELF',
      tone: eqActive ? 'cyan' : 'off',
    },
    {
      id: 'pfm',
      label: 'PFM',
      detail: epicenter.enabled ? `${Math.round(epicenter.pfmSubsonicHz)}` : undefined,
      tone: !bypass && epicenter.enabled ? 'orange' : 'off',
    },
    {
      id: 'limiter',
      label: 'LIMITER',
      detail: limitingNow ? `-${grAbs.toFixed(1)}` : undefined,
      tone: !bypass && limiterEnabled ? (limitingNow ? 'amber' : 'cyan') : 'off',
    },
  ];

  return (
    <div className="final-output-block" role="region" aria-label="Master Final Output Cascade">
      <div className="final-output-head">
        <button
          type="button"
          className="final-output-toggle"
          aria-expanded={expanded}
          aria-controls="final-output-canvas-wrap"
          onClick={() => setExpanded((prev) => !prev)}
        >
          <Layers size={12} aria-hidden="true" />
          <span>Master Final Output Cascade</span>
          {expanded ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
        </button>
      </div>

      <div className="cascade-strip mono" aria-label="Active DSP signal chain">
        {stages.map((stage, idx) => (
          <Fragment key={stage.id}>
            <span className={`cascade-pill cascade-pill--${stage.tone}`}>
              {stage.label}
              {stage.detail && <span className="cascade-detail">{stage.detail}</span>}
            </span>
            {idx < stages.length - 1 && (
              <span className="cascade-arrow" aria-hidden="true">
                →
              </span>
            )}
          </Fragment>
        ))}
      </div>

      {expanded && (
        <div id="final-output-canvas-wrap" className="canvas-frame">
          <canvas
            ref={canvasRef}
            className="eq-canvas eq-canvas--master"
            aria-label="Master net frequency response and post-DSP spectrum"
          />
        </div>
      )}
    </div>
  );
}
