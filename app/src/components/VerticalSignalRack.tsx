import { Fragment, type ReactNode } from 'react';
import {
  Activity,
  ArrowDownToLine,
  ChevronDown,
  ChevronRight,
  Power,
  ShieldCheck,
  SlidersHorizontal,
  Speaker,
  Waves,
} from 'lucide-react';
import type {
  RackModuleId,
  RackNodeState,
  SignalRackSnapshot,
} from '../core/models/SignalRackModel';
import { RackBypassRailCable, RackCableConnector } from './RackCableConnector';

export interface VerticalSignalRackProps {
  readonly snapshot: SignalRackSnapshot;
  readonly selectedModuleId: RackModuleId;
  readonly expandedModuleId?: RackModuleId | null;
  readonly accordionMode?: boolean;
  readonly hoveredModuleId: RackModuleId | null;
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
    case 'output':
      return <ShieldCheck size={14} aria-hidden="true" />;
  }
}

/**
 * Obsidian Studio Vertical Signal Rack (FL Studio Patcher / 19-inch hardware rail aesthetic)
 * showing exact real-time DSP cascade order with animated SVG patch cables, curved side
 * bypass routing, quick power LEDs, and narrow-mode inline accordion expansion.
 */
export function VerticalSignalRack({
  snapshot,
  selectedModuleId,
  expandedModuleId = null,
  accordionMode = false,
  hoveredModuleId,
  onSelectModule,
  onCollapseAll,
  onHoverModule,
  onToggleModule,
  renderInlineEditor,
}: VerticalSignalRackProps) {
  const { inputTerminal, modules, outputTerminal, cables } = snapshot;

  const renderTerminal = (terminal: RackNodeState, isInput: boolean) => (
    <div
      className={`rack-terminal ${terminal.hasActivity ? 'rack-terminal--live' : ''} ${
        terminal.bypassed ? 'rack-terminal--muted' : ''
      }`}
    >
      <span className="rack-screw rack-screw--tl" aria-hidden="true" />
      <span className="rack-screw rack-screw--tr" aria-hidden="true" />

      <div className="rack-terminal-left">
        <span
          className={`rack-activity-led ${terminal.hasActivity ? 'rack-activity-led--on' : ''}`}
          aria-hidden="true"
        />
        <span className="rack-terminal-icon" aria-hidden="true">
          {isInput ? <ArrowDownToLine size={13} /> : <Speaker size={13} />}
        </span>
        <div className="rack-terminal-copy">
          <div className="rack-terminal-title">
            <span className="rack-terminal-tag mono">{terminal.label}</span>
            <span className="rack-terminal-sub">{terminal.subtitle}</span>
          </div>
        </div>
      </div>

      <div className="rack-terminal-right mono">
        <span className="rack-readout-pill">{terminal.readout}</span>
        {terminal.secondaryReadout && (
          <span className="rack-terminal-meta">{terminal.secondaryReadout}</span>
        )}
      </div>
    </div>
  );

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
            {snapshot.globalBypass ? 'MASTER BYPASS' : '4-STAGE DSP'}
          </span>
        </div>
      </div>

      <div className="signal-rack-rails scroll-area">
        {/* IN Terminal */}
        {renderTerminal(inputTerminal, true)}

        {/* Cable: IN -> Auto-Leveler */}
        {cables[0] && <RackCableConnector cable={cables[0]} />}

        {/* Ordered DSP Rack Modules */}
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
                  <div className="rack-inline-accordion" role="region" aria-label={`${mod.label} controls`}>
                    {renderInlineEditor(moduleId)}
                  </div>
                )}
              </div>

              {nextCable && <RackCableConnector cable={nextCable} />}
            </Fragment>
          );
        })}

        {/* OUT Terminal */}
        {renderTerminal(outputTerminal, false)}
      </div>
    </aside>
  );
}
