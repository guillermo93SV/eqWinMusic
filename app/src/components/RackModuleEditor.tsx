import { RotateCcw, SlidersHorizontal } from 'lucide-react';
import type {
  EpicenterDto,
  EqBandDto,
  EqMode,
  InputLevelerDto,
} from '../core/models/AudioTypes';
import type { AuxPassFilterKind } from '../core/models/EqModeTemplates';
import type { AuxPassFilterPatch } from '../core/models/EqProfileModel';
import type { RackModuleId } from '../core/models/SignalRackModel';
import type { LiveSpectrumController } from '../core/services/LiveSpectrumController';
import { BasicEqView } from './BasicEqView';
import { EpicenterPanel } from './EpicenterPanel';
import { GraphicEqView } from './GraphicEqView';
import { InputLevelerPanel } from './InputLevelerPanel';
import { OutputStagePanel } from './OutputStagePanel';
import { ParametricEqCanvas } from './ParametricEqCanvas';

export interface RackModuleEditorProps {
  readonly selectedModuleId: RackModuleId;
  readonly eqMode: EqMode;
  readonly bands: readonly EqBandDto[];
  readonly hpfBand: EqBandDto;
  readonly lpfBand: EqBandDto;
  readonly epicenter: EpicenterDto;
  readonly inputLeveler: InputLevelerDto;
  readonly inputRmsDbfs: number;
  readonly inputLevelerGainDb: number;
  readonly epicenterGrDb: number;
  readonly preampDb: number;
  readonly suggestedPreampDb: number;
  readonly limiterEnabled: boolean;
  readonly limiterGainReductionDb: number;
  readonly engineActive: boolean;
  readonly balance: number;
  readonly bypass: boolean;
  readonly clipLatched: boolean;
  readonly spectrumController: LiveSpectrumController;
  readonly inline?: boolean;
  readonly onSelectEqMode: (mode: EqMode) => void;
  readonly onUpdateBand: (bandId: string, patch: Partial<EqBandDto>) => void;
  readonly onAddBand: (partial?: Partial<EqBandDto>) => void;
  readonly onRemoveBand: (bandId: string) => void;
  readonly onUpdateAuxFilter: (kind: AuxPassFilterKind, patch: AuxPassFilterPatch) => void;
  readonly onResetEq: () => void;
  readonly onChangeEpicenter: (patch: Partial<EpicenterDto>) => void;
  readonly onChangeInputLeveler: (patch: Partial<InputLevelerDto>) => void;
  readonly onChangePreampDb: (preampDb: number) => void;
  readonly onToggleLimiter: () => void;
  readonly onApplyAutoPreamp: () => void;
  readonly onChangeBalance: (balance: number) => void;
  readonly onResetClip: () => void;
}

const EQ_MODE_OPTIONS: readonly { id: EqMode; label: string }[] = [
  { id: 'basic', label: 'Basic 3-Band' },
  { id: 'advanced', label: '10-Band ISO' },
  { id: 'expert', label: 'Expert Parametric' },
];

/**
 * Clean, single-focus module editor panel rendering only the controls for
 * the selected rack node (EQ + Shelves, Epicenter Bass, Auto-Leveler, or PFM + Limiter).
 */
export function RackModuleEditor({
  selectedModuleId,
  eqMode,
  bands,
  hpfBand,
  lpfBand,
  epicenter,
  inputLeveler,
  inputRmsDbfs,
  inputLevelerGainDb,
  epicenterGrDb,
  preampDb,
  suggestedPreampDb,
  limiterEnabled,
  limiterGainReductionDb,
  engineActive,
  balance,
  bypass,
  clipLatched,
  spectrumController,
  inline = false,
  onSelectEqMode,
  onUpdateBand,
  onAddBand,
  onRemoveBand,
  onUpdateAuxFilter,
  onResetEq,
  onChangeEpicenter,
  onChangeInputLeveler,
  onChangePreampDb,
  onToggleLimiter,
  onApplyAutoPreamp,
  onChangeBalance,
  onResetClip,
}: RackModuleEditorProps) {
  const shellClass = inline
    ? `rack-editor rack-editor--inline rack-editor--${selectedModuleId}`
    : `hw-card rack-editor rack-editor--${selectedModuleId} bypass-dim`;

  return (
    <div className={shellClass} role="region" aria-label="Selected Rack Module Editor">
      {selectedModuleId === 'eq' && (
        <div className="module-editor-panel">
          <div className="eq-editor-toolbar">
            <div className="epicenter-title-static">
              <span className="eq-led eq-led--on" aria-hidden="true" />
              <SlidersHorizontal size={14} className="eq-icon" aria-hidden="true" />
              <span className="epicenter-name">EQ + SHELVES</span>
            </div>

            <div className="eq-toolbar-right">
              <div className="eq-mode-switcher" role="tablist" aria-label="Equalizer mode">
                {EQ_MODE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={eqMode === opt.id}
                    className={`eq-mode-pill ${eqMode === opt.id ? 'eq-mode-pill--active' : ''}`}
                    onClick={() => onSelectEqMode(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                className="mini-badge-btn"
                aria-label="Flatten all EQ bands"
                onClick={onResetEq}
              >
                <RotateCcw size={11} aria-hidden="true" />
                <span>Flatten</span>
              </button>
            </div>
          </div>

          {eqMode === 'basic' && (
            <BasicEqView
              bands={bands}
              hpfBand={hpfBand}
              lpfBand={lpfBand}
              embedded
              onChangeBandGain={(id, gainDb) => onUpdateBand(id, { gainDb })}
              onUpdateAuxFilter={onUpdateAuxFilter}
              onResetAll={onResetEq}
            />
          )}

          {eqMode === 'advanced' && (
            <GraphicEqView
              bands={bands}
              hpfBand={hpfBand}
              lpfBand={lpfBand}
              embedded
              onChangeBandGain={(id, gainDb) => onUpdateBand(id, { gainDb })}
              onUpdateAuxFilter={onUpdateAuxFilter}
              onResetAll={onResetEq}
            />
          )}

          {eqMode === 'expert' && (
            <ParametricEqCanvas
              bands={bands}
              epicenter={epicenter}
              bypass={bypass}
              spectrumController={spectrumController}
              embedded
              onUpdateBand={onUpdateBand}
              onAddBand={onAddBand}
              onRemoveBand={onRemoveBand}
              onResetAll={onResetEq}
            />
          )}
        </div>
      )}

      {selectedModuleId === 'epicenter' && (
        <EpicenterPanel
          epicenter={epicenter}
          levelerGrDb={epicenterGrDb}
          embedded
          onChange={onChangeEpicenter}
        />
      )}

      {selectedModuleId === 'leveler' && (
        <InputLevelerPanel
          inputLeveler={inputLeveler}
          inputRmsDbfs={inputRmsDbfs}
          appliedGainDb={inputLevelerGainDb}
          embedded
          onChange={onChangeInputLeveler}
        />
      )}

      {selectedModuleId === 'output' && (
        <OutputStagePanel
          preampDb={preampDb}
          suggestedPreampDb={suggestedPreampDb}
          limiterEnabled={limiterEnabled}
          limiterGainReductionDb={limiterGainReductionDb}
          engineActive={engineActive}
          epicenter={epicenter}
          balance={balance}
          clipLatched={clipLatched}
          embedded
          onChangePreampDb={onChangePreampDb}
          onToggleLimiter={onToggleLimiter}
          onApplyAutoPreamp={onApplyAutoPreamp}
          onChangePfmHz={(pfmSubsonicHz) => onChangeEpicenter({ pfmSubsonicHz })}
          onChangeBalance={onChangeBalance}
          onResetClip={onResetClip}
        />
      )}
    </div>
  );
}
