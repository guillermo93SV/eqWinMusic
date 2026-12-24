import type { CSSProperties } from 'react';
import { RotateCcw } from 'lucide-react';
import { AudioMath } from '../core/models/AudioMath';
import type { EpicenterDto, EqBandDto } from '../core/models/AudioTypes';
import { isAuxPassFilterBand, type AuxPassFilterKind } from '../core/models/EqModeTemplates';
import { EqProfileModel, type AuxPassFilterPatch } from '../core/models/EqProfileModel';
import type { LiveSpectrumController } from '../core/services/LiveSpectrumController';
import { MiniCurvePreview } from './MiniCurvePreview';
import { PassFilterStrip } from './PassFilterStrip';

export interface BasicEqViewProps {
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

const BASIC_LABELS = ['Bass', 'Mids', 'Treble'];

export function BasicEqView({
  bands,
  hpfBand,
  lpfBand,
  epicenter,
  bypass,
  spectrumController,
  onChangeBandGain,
  onUpdateAuxFilter,
  onResetAll,
}: BasicEqViewProps) {
  const displayBands = bands.filter((band) => !isAuxPassFilterBand(band)).slice(0, 3);

  return (
    <section className="hw-card bypass-dim" aria-label="Basic 3-Band Equalizer">
      <div className="section-toolbar">
        <span className="section-title">Basic 3-Band Tone Control</span>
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

      <div className="basic-grid">
        {displayBands.map((band, index) => {
          const spec = EqProfileModel.BASIC_SPECS[index];
          const label = spec?.label ?? BASIC_LABELS[index] ?? `Band ${index + 1}`;
          const progress = `${((band.gainDb + 12) / 24) * 100}%`;

          return (
            <div key={band.id} className="basic-card">
              <div style={{ textAlign: 'center' }}>
                <div className="basic-card-label">{label}</div>
                <div className="basic-card-freq mono">
                  {AudioMath.formatFrequency(band.frequencyHz)}
                </div>
              </div>

              <div className="vertical-fader-shell">
                <div className="vertical-fader-zero" aria-hidden="true" />
                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={0.5}
                  value={AudioMath.clamp(band.gainDb, -12, 12)}
                  aria-label={`${label} gain`}
                  aria-valuetext={AudioMath.formatDb(band.gainDb)}
                  className="eq-range vertical-fader-input"
                  style={{ '--slider-progress': progress } as CSSProperties}
                  onChange={(e) => onChangeBandGain(band.id, Number(e.target.value))}
                  onDoubleClick={() => onChangeBandGain(band.id, 0)}
                  title="Double-click to reset to 0.0 dB"
                />
              </div>

              <span className="value-pill mono">{AudioMath.formatDb(band.gainDb)}</span>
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
