import { useEffect, useRef, useState } from 'react';
import { Plus, RotateCcw } from 'lucide-react';
import { FrequencyResponseCalculator } from '../core/dsp/FrequencyResponseCalculator';
import { AudioMath } from '../core/models/AudioMath';
import type { EqBandDto } from '../core/models/AudioTypes';
import { EqBandModel } from '../core/models/EqBandModel';
import { EqProfileModel } from '../core/models/EqProfileModel';
import { CanvasPlotRenderer } from '../core/rendering/CanvasPlotRenderer';
import type {
  LiveSpectrumController,
  SpectrumBadgeLabel,
} from '../core/services/LiveSpectrumController';
import { BandInspector } from './BandInspector';
import { PeakMeterOverlay } from './PeakMeterOverlay';

export interface ParametricEqCanvasProps {
  readonly bands: readonly EqBandDto[];
  readonly bypass: boolean;
  readonly spectrumController: LiveSpectrumController;
  readonly onUpdateBand: (bandId: string, patch: Partial<EqBandDto>) => void;
  readonly onAddBand: (partial?: Partial<EqBandDto>) => void;
  readonly onRemoveBand: (bandId: string) => void;
  readonly onResetAll: () => void;
}

interface MeterState {
  peakLeft: number;
  peakRight: number;
  peakHoldLeft: number;
  peakHoldRight: number;
  badgeLabel: SpectrumBadgeLabel;
}

export function ParametricEqCanvas({
  bands,
  bypass,
  spectrumController,
  onUpdateBand,
  onAddBand,
  onRemoveBand,
  onResetAll,
}: ParametricEqCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<CanvasPlotRenderer | null>(null);
  const dragBandIdRef = useRef<string | null>(null);

  const [selectedBandId, setSelectedBandId] = useState<string | null>(bands[0]?.id ?? null);
  const [hoveredBandId, setHoveredBandId] = useState<string | null>(null);
  const [meters, setMeters] = useState<MeterState>({
    peakLeft: 0,
    peakRight: 0,
    peakHoldLeft: 0,
    peakHoldRight: 0,
    badgeLabel: spectrumController.getSnapshot().badgeLabel,
  });

  const stateRef = useRef({ bands, bypass, selectedBandId, hoveredBandId });
  stateRef.current = { bands, bypass, selectedBandId, hoveredBandId };

  useEffect(() => {
    if (!bands.some((b) => b.id === selectedBandId)) {
      setSelectedBandId(bands[0]?.id ?? null);
    }
  }, [bands, selectedBandId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const calculator = new FrequencyResponseCalculator();
    const renderer = new CanvasPlotRenderer(undefined, calculator);
    rendererRef.current = renderer;

    let frameId = 0;
    let lastTime = performance.now();
    let lastMeterSync = 0;

    const draw = (now: number) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(260, Math.round(rect.width));
      const height = Math.max(180, Math.round(rect.height));

      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      renderer.setSize(width, height);

      const deltaSec = (now - lastTime) / 1000;
      lastTime = now;
      const cur = stateRef.current;
      const snapshot = spectrumController.sampleForRender(deltaSec, cur.bands, cur.bypass);

      renderer.render(ctx, {
        bands: cur.bands,
        selectedBandId: cur.selectedBandId,
        hoveredBandId: cur.hoveredBandId,
        bypass: cur.bypass,
        interactiveNodes: true,
        spectrumBins: snapshot.bins,
      });

      if (now - lastMeterSync >= 50) {
        lastMeterSync = now;
        setMeters({
          peakLeft: snapshot.peakLeft,
          peakRight: snapshot.peakRight,
          peakHoldLeft: snapshot.peakHoldLeft,
          peakHoldRight: snapshot.peakHoldRight,
          badgeLabel: snapshot.badgeLabel,
        });
      }

      frameId = requestAnimationFrame(draw);
    };

    frameId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frameId);
  }, [spectrumController]);

  const getCanvasPoint = (
    e: React.PointerEvent<HTMLCanvasElement> | React.MouseEvent<HTMLCanvasElement>,
  ) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    const { x, y } = getCanvasPoint(e);
    const hit = renderer.hitTestNode(x, y, bands, 15);
    if (hit) {
      setSelectedBandId(hit.id);
      dragBandIdRef.current = hit.id;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    const { x, y } = getCanvasPoint(e);

    if (dragBandIdRef.current) {
      const freqHz = Math.round(renderer.xToFreq(x));
      const gainDb = AudioMath.round(renderer.yToDb(y), 1);
      onUpdateBand(dragBandIdRef.current, { frequencyHz: freqHz, gainDb });
      return;
    }

    const hit = renderer.hitTestNode(x, y, bands, 15);
    setHoveredBandId(hit?.id ?? null);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragBandIdRef.current) {
      dragBandIdRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    const { x, y } = getCanvasPoint(e);
    const hit = renderer.hitTestNode(x, y, bands, 15);
    if (hit) {
      onUpdateBand(hit.id, { gainDb: 0 });
    } else if (bands.length < EqProfileModel.MAX_EXPERT_BANDS) {
      onAddBand({
        frequencyHz: Math.round(renderer.xToFreq(x)),
        gainDb: AudioMath.round(renderer.yToDb(y), 1),
        qFactor: 1.414,
      });
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const targetId = hoveredBandId ?? selectedBandId;
    if (!targetId) return;
    const band = bands.find((b) => b.id === targetId);
    if (!band) return;

    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const nextQ = AudioMath.clamp(band.qFactor * factor, EqBandModel.MIN_Q, EqBandModel.MAX_Q);
    onUpdateBand(band.id, { qFactor: AudioMath.round(nextQ, 2) });
  };

  const selectedIndex = bands.findIndex((b) => b.id === selectedBandId);
  const selectedBand = selectedIndex >= 0 ? bands[selectedIndex] : bands[0] ?? null;

  return (
    <section className="hw-card bypass-dim" aria-label="Expert Parametric Equalizer">
      <div className="section-toolbar">
        <span className="section-title">
          Expert Parametric EQ ({bands.length}/{EqProfileModel.MAX_EXPERT_BANDS})
        </span>
        <div className="control-actions">
          <button
            type="button"
            className="mini-badge-btn mini-badge-btn--active"
            disabled={bands.length >= EqProfileModel.MAX_EXPERT_BANDS}
            onClick={() => onAddBand({ frequencyHz: 1000, gainDb: 0 })}
          >
            <Plus size={11} aria-hidden="true" />
            <span>Add Band</span>
          </button>
          <button type="button" className="mini-badge-btn" onClick={onResetAll}>
            <RotateCcw size={11} aria-hidden="true" />
            <span>Flatten</span>
          </button>
        </div>
      </div>

      <div className="canvas-frame">
        <canvas
          ref={canvasRef}
          className="eq-canvas"
          aria-label="Interactive parametric equalizer curve"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={() => {
            if (!dragBandIdRef.current) setHoveredBandId(null);
          }}
          onDoubleClick={handleDoubleClick}
          onWheel={handleWheel}
        />
        <span className="canvas-hint">Drag nodes · Scroll for Q · Double-click to add</span>
        <PeakMeterOverlay
          peakLeft={meters.peakLeft}
          peakRight={meters.peakRight}
          peakHoldLeft={meters.peakHoldLeft}
          peakHoldRight={meters.peakHoldRight}
          badgeLabel={meters.badgeLabel}
        />
      </div>

      <div className="band-pills" role="list" aria-label="Active EQ bands">
        {bands.map((band, index) => (
          <button
            key={band.id}
            type="button"
            className={`band-pill mono ${
              band.id === selectedBand?.id ? 'band-pill--selected' : ''
            } ${!band.enabled ? 'band-pill--disabled' : ''}`}
            onClick={() => setSelectedBandId(band.id)}
          >
            {index + 1}·{AudioMath.formatFrequencyShort(band.frequencyHz)}
          </button>
        ))}
      </div>

      {selectedBand && (
        <BandInspector
          band={selectedBand}
          bandNumber={Math.max(1, selectedIndex + 1)}
          canDelete={bands.length > 1}
          onUpdateBand={onUpdateBand}
          onRemoveBand={onRemoveBand}
        />
      )}
    </section>
  );
}
