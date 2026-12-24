import type { CSSProperties } from 'react';
import { RotateCcw } from 'lucide-react';
import { AudioMath } from '../core/models/AudioMath';
import type { EpicenterDto, EqBandDto } from '../core/models/AudioTypes';
import { isAuxPassFilterBand, type AuxPassFilterKind } from '../core/models/EqModeTemplates';
import type { AuxPassFilterPatch } from '../core/models/EqProfileModel';
import type { LiveSpectrumController } from '../core/services/LiveSpectrumController';
import { MiniCurvePreview } from './MiniCurvePreview';
import { PassFilterStrip } from './PassFilterStrip';

export interface GraphicEqViewProps {
  readonly bands: readonly EqBandDto[];
  readonly hpfBand: EqBandDto;
  readonly lpfBand: EqBandDto;
  readonly epicenter?: EpicenterDto;
  readonly bypass: boolean;
  readonly spectrumController: LiveSpectrumController;
  readonly onChangeBandGain: (bandId: string, gainDb: number) => void;
  readonly onUpdateAuxFilter: (kind: AuxPassFilterKind, patch: AuxPassFilterPatch) => void;
  readonly onResetAll: () => void;
}

export function GraphicEqView({
  bands,
  hpfBand,
  lpfBand,
  epicenter,
  bypass,
  spectrumController,
  onChangeBandGain,
  onUpdateAuxFilter,
  onResetAll,
}: GraphicEqViewProps) {
  const graphicBands = bands.filter((band) => !isAuxPassFilterBand(band));

  return (
    <section className="hw-card bypass-dim" aria-label="10-Band ISO Graphic Equalizer">
      <div className="section-toolbar">
        <span className="section-title">10-Band ISO Graphic EQ</span>
        <button type="button" className="mini-badge-btn" onClick={onResetAll}>
          <RotateCcw size={11} aria-hidden="true" />
          <span>Flatten</span>
        </button>
      </div>

      <MiniCurvePreview
        bands={bands}
        bypass={bypass}
        epicenter={epicenter}
        spectrumController={spectrumController}
      />

      <div className="graphic-faders">
        {graphicBands.map((band) => {
          const clamped = AudioMath.clamp(band.gainDb, -12, 12);
          const progress = `${((clamped + 12) / 24) * 100}%`;
          const dbClass =
            band.gainDb > 0.1
              ? 'iso-db iso-db--boost'
              : band.gainDb < -0.1
                ? 'iso-db iso-db--cut'
                : 'iso-db';

          return (
            <div key={band.id} className="iso-col">
              <span className={`${dbClass} mono`}>
                {band.gainDb > 0 ? `+${band.gainDb.toFixed(1)}` : band.gainDb.toFixed(1)}
              </span>

              <div className="iso-fader-shell">
                <div className="vertical-fader-zero" aria-hidden="true" />
                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={0.5}
                  value={clamped}
                  aria-label={`${AudioMath.formatFrequency(band.frequencyHz)} band gain`}
                  aria-valuetext={AudioMath.formatDb(band.gainDb)}
                  className="eq-range iso-fader-input"
                  style={{ '--slider-progress': progress } as CSSProperties}
                  onChange={(e) => onChangeBandGain(band.id, Number(e.target.value))}
                  onDoubleClick={() => onChangeBandGain(band.id, 0)}
                  title={`${AudioMath.formatFrequency(band.frequencyHz)} · Double-click to reset`}
                />
              </div>

              <span className="iso-freq mono">
                {AudioMath.formatFrequencyShort(band.frequencyHz)}
              </span>
            </div>
          );
        })}
      </div>

      <PassFilterStrip
        hpfBand={hpfBand}
        lpfBand={lpfBand}
        onUpdateAuxFilter={onUpdateAuxFilter}
      />
    </section>
  );
}
