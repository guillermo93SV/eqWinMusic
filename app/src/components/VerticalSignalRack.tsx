import { Fragment, type ReactNode } from 'react';
import {
  Activity,
  ArrowDownToLine,
  ChevronDown,
  ChevronRight,
  Power,
  SlidersHorizontal,
  Waves,
} from 'lucide-react';
import type { CaptureDeviceDto } from '../core/models/AudioTypes';
import type {
  RackModuleId,
  SignalRackSnapshot,
} from '../core/models/SignalRackModel';
import { RackBypassRailCable, RackCableConnector } from './RackCableConnector';

export interface VerticalSignalRackProps {
  readonly snapshot: SignalRackSnapshot;
  readonly captureDevices: readonly CaptureDeviceDto[];
  readonly selectedCaptureId: string;
  readonly selectedModuleId: RackModuleId;
  readonly expandedModuleId?: RackModuleId | null;
  readonly accordionMode?: boolean;
  readonly hoveredModuleId: RackModuleId | null;
  readonly onSelectCaptureDevice: (captureDeviceId: string) => void;
  readonly onSelectModule: (moduleId: RackModuleId) => void;
  readonly onCollapseAll?: () => void;
  readonly onHoverModule: (moduleId: RackModuleId | null) => void;
  readonly onToggleModule: (moduleId: RackModuleId) => void;
  readonly renderInlineEditor?: (moduleId: RackModuleId) => ReactNode;
}

function renderModuleIcon(moduleId: RackModuleId) {
  switch (moduleId) {
    case 'leveler':
      return <Activity size={14} aria-hidden="true" />;
    case 'epicenter':
      return <Waves size={14} aria-hidden="true" />;
    case 'eq':
      return <SlidersHorizontal size={14} aria-hidden="true" />;
  }
}

/**
 * Streamlined 3-Stage Studio Vertical Signal Rack ("Warm Studio Graphite & Brass"):
 * Compact single-line IN jack strip feeding Auto-Leveler -> Epicenter Bass -> EQ + Shelves
 * with animated SVG patch cables, curved side bypass arcs, and collapsible accordion mode.
 */
export function VerticalSignalRack({
  snapshot,
  captureDevices,
  selectedCaptureId,
  selectedModuleId,
  expandedModuleId = null,
  accordionMode = false,
  hoveredModuleId,
  onSelectCaptureDevice,
  onSelectModule,
  onCollapseAll,
  onHoverModule,
  onToggleModule,
  renderInlineEditor,
}: VerticalSignalRackProps) {
  const { inputTerminal, modules, cables } = snapshot;

  return (
    <aside
      className={`signal-rack ${snapshot.globalBypass ? 'signal-rack--global-bypass' : ''}`}
      aria-label="Vertical DSP Signal Chain Rack"
    >
      <div className="signal-rack-head">
        <span className="signal-rack-title">SIGNAL RACK</span>
        <div className="signal-rack-head-actions">
          {accordionMode && expandedModuleId !== null && onCollapseAll && (
            <button
              type="button"
              className="rack-collapse-btn"
              onClick={onCollapseAll}
              aria-label="Collapse open effect settings"
            >
              Collapse
            </button>
          )}
          <span className="signal-rack-chain-tag mono">
            {snapshot.globalBypass ? 'MASTER BYPASS' : '3-STAGE RACK'}
          </span>
        </div>
      </div>

      <div className="signal-rack-rails scroll-area">
        {/* Compact interactive single-line IN Source Selector */}
        <div
          className={`rack-terminal rack-terminal--compact ${
            inputTerminal.hasActivity ? 'rack-terminal--live' : ''
          }`}
        >
          <div className="rack-terminal-left">
            <span
              className={`rack-activity-led ${
                inputTerminal.hasActivity ? 'rack-activity-led--on' : ''
              }`}
              aria-hidden="true"
            />
            <span className="rack-terminal-icon" aria-hidden="true">
              <ArrowDownToLine size={12} />
            </span>
            <span className="rack-terminal-tag mono">{inputTerminal.label}</span>
            {captureDevices.length > 0 ? (
              <select
                className="rack-input-select"
                aria-label="Audio input capture source"
                value={selectedCaptureId}
                onChange={(e) => onSelectCaptureDevice(e.target.value)}
              >
                {captureDevices.map((dev) => (
                  <option key={dev.id} value={dev.id}>
                    {dev.isVirtualCable ? `★ ${dev.name} (System)` : dev.name}
                  </option>
                ))}
              </select>
            ) : (
              <span className="rack-terminal-sub">{inputTerminal.subtitle}</span>
            )}
          </div>

          <span className="rack-readout-pill rack-terminal-readout mono">
            {inputTerminal.readout}
          </span>
        </div>

        {/* Cable: IN -> Auto-Leveler */}
        {cables[0] && <RackCableConnector cable={cables[0]} />}

        {/* Ordered Actionable DSP Rack Modules */}
        {modules.map((mod, idx) => {
          const moduleId = mod.id as RackModuleId;
          const isExpanded = accordionMode ? expandedModuleId === moduleId : false;
          const isSelected = accordionMode ? isExpanded : selectedModuleId === moduleId;
          const isHovered = hoveredModuleId === moduleId;
          const nextCable = cables[idx + 1];

          return (
            <Fragment key={mod.id}>
              <div
                className={`rack-unit-wrap ${mod.bypassed ? 'rack-unit-wrap--bypassed' : ''}`}
                onMouseEnter={() => onHoverModule(moduleId)}
                onMouseLeave={() => onHoverModule(null)}
              >
                <div
                  role="button"
                  tabIndex={0}
                  aria-pressed={!accordionMode ? isSelected : undefined}
                  aria-expanded={accordionMode ? isExpanded : undefined}
                  aria-label={
                    accordionMode
                      ? `${isExpanded ? 'Collapse' : 'Expand'} ${mod.label} settings`
                      : `Select ${mod.label} module`
                  }
                  className={`rack-unit rack-unit--${mod.accent} ${
                    isSelected ? 'rack-unit--selected' : ''
                  } ${isHovered ? 'rack-unit--hovered' : ''} ${
                    mod.bypassed ? 'rack-unit--bypassed' : ''
                  }`}
                  onClick={() => onSelectModule(moduleId)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectModule(moduleId);
                    }
                  }}
                >
                  <span className="rack-accent-bar" aria-hidden="true" />
                  <span className="rack-screw rack-screw--tl" aria-hidden="true" />
                  <span className="rack-screw rack-screw--bl" aria-hidden="true" />

                  <div className="rack-unit-main">
                    <div className="rack-unit-top">
                      <div className="rack-unit-identity">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={mod.enabled}
                          aria-label={`Toggle ${mod.label} power`}
                          className={`rack-led-btn rack-led-btn--${mod.accent} ${
                            mod.enabled && !snapshot.globalBypass ? 'rack-led-btn--on' : ''
                          }`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleModule(moduleId);
                          }}
                        >
                          <span className="rack-led-dot" aria-hidden="true" />
                          <Power size={10} aria-hidden="true" />
                        </button>

                        <span className={`rack-unit-icon rack-unit-icon--${mod.accent}`}>
                          {renderModuleIcon(moduleId)}
                        </span>

                        <div className="rack-unit-titles">
                          <span className="rack-unit-name">{mod.label}</span>
                          <span className="rack-unit-sub">{mod.subtitle}</span>
                        </div>
                      </div>

                      <div className="rack-unit-status">
                        {mod.alertBadge && (
                          <span className="rack-alert-pill mono">{mod.alertBadge}</span>
                        )}
                        {accordionMode ? (
                          <span
                            className={`rack-expand-chip ${isExpanded ? 'rack-expand-chip--open' : ''}`}
                            aria-hidden="true"
                          >
                            <span>{isExpanded ? 'Hide' : 'Tune'}</span>
                            <ChevronDown
                              size={12}
                              className={`rack-expand-chevron ${isExpanded ? 'rack-expand-chevron--open' : ''}`}
                            />
                          </span>
                        ) : (
                          <span
                            className={`rack-pointer ${isSelected ? 'rack-pointer--active' : ''}`}
                            aria-hidden="true"
                          >
                            <ChevronRight size={14} />
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="rack-unit-telemetry mono">
                      <span
                        className={`rack-readout-pill ${
                          !mod.bypassed ? `rack-readout-pill--${mod.accent}` : ''
                        }`}
                      >
                        {mod.readout}
                      </span>
                      {mod.secondaryReadout && (
                        <span className="rack-secondary-readout">{mod.secondaryReadout}</span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Curved dashed gray bypass cable along right rail when unit is bypassed */}
                {mod.bypassed && <RackBypassRailCable />}

                {/* Narrow-mode collapsible inline accordion slot inside the rack */}
                {accordionMode && isExpanded && renderInlineEditor && (
                  <div
                    className="rack-inline-accordion"
                    role="region"
                    aria-label={`${mod.label} controls`}
                  >
                    {renderInlineEditor(moduleId)}
                  </div>
                )}
              </div>

              {nextCable && <RackCableConnector cable={nextCable} />}
            </Fragment>
          );
        })}
      </div>
    </aside>
  );
}
