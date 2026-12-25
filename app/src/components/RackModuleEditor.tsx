import { RotateCcw, SlidersHorizontal } from 'lucide-react';
import type {
  EpicenterDto,
  EqBandDto,
  EqMode,
  InputLevelerDto,
  StereoStageDto,
} from '../core/models/AudioTypes';
import type { AuxPassFilterKind } from '../core/models/EqModeTemplates';
import type { AuxPassFilterPatch } from '../core/models/EqProfileModel';
import type { RackModuleId } from '../core/models/SignalRackModel';
import type { LiveSpectrumController } from '../core/services/LiveSpectrumController';
import { BasicEqView } from './BasicEqView';
import { EpicenterPanel } from './EpicenterPanel';
import { GraphicEqView } from './GraphicEqView';
import { InputLevelerPanel } from './InputLevelerPanel';
import { ParametricEqCanvas } from './ParametricEqCanvas';
import { StereoStagePanel } from './StereoStagePanel';

export interface RackModuleEditorProps {
  readonly selectedModuleId: RackModuleId;
  readonly eqMode: EqMode;
  readonly bands: readonly EqBandDto[];
  readonly hpfBand: EqBandDto;
  readonly lpfBand: EqBandDto;
  readonly epicenter: EpicenterDto;
  readonly inputLeveler: InputLevelerDto;
  readonly stereoStage: StereoStageDto;
  readonly inputRmsDbfs: number;
  readonly inputLevelerGainDb: number;
  readonly epicenterGrDb: number;
  readonly bypass: boolean;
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
  readonly onChangeStereoStage: (patch: Partial<StereoStageDto>) => void;
}

const EQ_MODE_OPTIONS: readonly { id: EqMode; label: string }[] = [
  { id: 'basic', label: 'Basic 3-Band' },
  { id: 'advanced', label: '10-Band ISO' },
  { id: 'expert', label: 'Expert Parametric' },
];

/**
 * Clean, single-focus module editor panel rendering only the controls for
 * the selected rack node (EQ + Shelves, Epicenter Bass, or Auto-Leveler).
 */
export function RackModuleEditor({
  selectedModuleId,
  eqMode,
  bands,
  hpfBand,
  lpfBand,
  epicenter,
  inputLeveler,
  stereoStage,
  inputRmsDbfs,
  inputLevelerGainDb,
  epicenterGrDb,
  bypass,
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
  onChangeStereoStage,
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

      {selectedModuleId === 'stereo' && (
        <StereoStagePanel
          stereoStage={stereoStage}
          embedded
          onChange={onChangeStereoStage}
        />
      )}
    </div>
  );
}
