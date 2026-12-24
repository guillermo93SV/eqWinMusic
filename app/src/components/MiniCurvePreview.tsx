import { useEffect, useRef } from 'react';
import { FrequencyResponseCalculator } from '../core/dsp/FrequencyResponseCalculator';
import type { EqBandDto } from '../core/models/AudioTypes';
import { CanvasPlotRenderer } from '../core/rendering/CanvasPlotRenderer';
import { SpectrumSimulator } from '../core/rendering/SpectrumSimulator';

export interface MiniCurvePreviewProps {
  readonly bands: readonly EqBandDto[];
  readonly bypass: boolean;
}

/**
 * Compact live spectrum + EQ response curve preview reused across Basic and 10-Band views.
 */
export function MiniCurvePreview({ bands, bypass }: MiniCurvePreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bandsRef = useRef(bands);
  const bypassRef = useRef(bypass);

  bandsRef.current = bands;
  bypassRef.current = bypass;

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
    const spectrum = new SpectrumSimulator(56, calculator);

    let frameId = 0;
    let lastTime = performance.now();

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

      const deltaSec = (now - lastTime) / 1000;
      lastTime = now;
      const bins = spectrum.sample(deltaSec, bandsRef.current, bypassRef.current, calculator);

      renderer.render(ctx, {
        bands: bandsRef.current,
        selectedBandId: null,
        hoveredBandId: null,
        bypass: bypassRef.current,
        interactiveNodes: false,
        spectrumBins: bins,
      });

      frameId = requestAnimationFrame(draw);
    };

    frameId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frameId);
  }, []);

  return (
    <div className="canvas-frame" style={{ marginBottom: 10 }}>
      <canvas
        ref={canvasRef}
        className="eq-canvas eq-canvas--mini"
        aria-label="Live equalizer frequency response preview"
      />
    </div>
  );
}
