import { useEffect, useRef, useState } from 'react';
import { FrequencyResponseCalculator } from '../core/dsp/FrequencyResponseCalculator';
import type { EpicenterDto, EqBandDto } from '../core/models/AudioTypes';
import { CanvasPlotRenderer } from '../core/rendering/CanvasPlotRenderer';
import type {
  LiveSpectrumController,
  SpectrumBadgeLabel,
} from '../core/services/LiveSpectrumController';
import { PeakMeterOverlay } from './PeakMeterOverlay';

export interface MiniCurvePreviewProps {
  readonly bands: readonly EqBandDto[];
  readonly bypass: boolean;
  readonly epicenter?: EpicenterDto;
  readonly spectrumController: LiveSpectrumController;
}

interface MeterState {
  peakLeft: number;
  peakRight: number;
  peakHoldLeft: number;
  peakHoldRight: number;
  badgeLabel: SpectrumBadgeLabel;
}

/**
 * Compact live spectrum + EQ response curve preview reused across Basic and 10-Band views.
 */
export function MiniCurvePreview({
  bands,
  bypass,
  epicenter,
  spectrumController,
}: MiniCurvePreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bandsRef = useRef(bands);
  const bypassRef = useRef(bypass);
  const epicenterRef = useRef(epicenter);
  const [meters, setMeters] = useState<MeterState>({
    peakLeft: 0,
    peakRight: 0,
    peakHoldLeft: 0,
    peakHoldRight: 0,
    badgeLabel: spectrumController.getSnapshot().badgeLabel,
  });

  bandsRef.current = bands;
  bypassRef.current = bypass;
  epicenterRef.current = epicenter;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const calculator = new FrequencyResponseCalculator();
    const renderer = new CanvasPlotRenderer(
      { padding: { top: 10, right: 12, bottom: 20, left: 30 } },
      calculator,
    );

    let frameId = 0;
    let lastMeterSync = 0;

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
      renderer.setSize(width, height);

      const snapshot = spectrumController.tickAt(now, bandsRef.current, bypassRef.current);

      renderer.render(ctx, {
        bands: bandsRef.current,
        selectedBandId: null,
        hoveredBandId: null,
        bypass: bypassRef.current,
        interactiveNodes: false,
        spectrumBins: snapshot.bins,
        epicenter: epicenterRef.current,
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

  return (
    <div className="canvas-frame" style={{ marginBottom: 10 }}>
      <canvas
        ref={canvasRef}
        className="eq-canvas eq-canvas--mini"
        aria-label="Live equalizer frequency response preview"
      />
      <PeakMeterOverlay
        peakLeft={meters.peakLeft}
        peakRight={meters.peakRight}
        peakHoldLeft={meters.peakHoldLeft}
        peakHoldRight={meters.peakHoldRight}
        badgeLabel={meters.badgeLabel}
        compact
      />
    </div>
  );
}
