import { useMemo, useState, type MouseEvent } from 'react';
import {
  AudioWaveform,
  Layers,
  Minimize2,
  Power,
  Sliders,
} from 'lucide-react';
import type {
  ApoStatusDto,
  AudioDeviceDto,
  CaptureDeviceDto,
  EngineStatusDto,
} from '../core/models/AudioTypes';
import type { RackNodeState } from '../core/models/SignalRackModel';
import { EngineRoutingHelper } from '../core/services/EngineRoutingHelper';
import { ApoStatusBanner } from './ApoStatusBanner';
import { AudioIoBar } from './AudioIoBar';

export type WorkspaceView = 'rack' | 'mixer';

export interface HeaderBarProps {
  readonly inputTerminal: RackNodeState;
  readonly devices: readonly AudioDeviceDto[];
  readonly captureDevices: readonly CaptureDeviceDto[];
  readonly selectedCaptureId: string;
  readonly selectedDeviceId: string;
  readonly enabled: boolean;
  readonly apoStatus: ApoStatusDto | null;
  readonly engineStatus: EngineStatusDto | null;
  readonly autostartEnabled: boolean;
  readonly isTauri: boolean;
  readonly workspaceView: WorkspaceView;
  readonly onSelectWorkspaceView: (view: WorkspaceView) => void;
  readonly onSelectCaptureDevice: (captureDeviceId: string) => void;
  readonly onSelectDevice: (deviceId: string) => void;
  readonly onToggleEnabled: () => void;
  readonly onToggleAutostart: (enabled: boolean) => Promise<void>;
  readonly onToggleLowLatency: (enabled: boolean) => Promise<void>;
  readonly onStartPassthrough: (
    captureDeviceId: string | null,
    renderDeviceId: string | null,
  ) => Promise<void>;
  readonly onStopPassthrough: () => Promise<void>;
  readonly onHideToTray: () => void;
  readonly onStartDrag: () => void;
}

const WORKSPACE_TABS: readonly { id: WorkspaceView; label: string }[] = [
  { id: 'rack', label: 'Signal Rack' },
  { id: 'mixer', label: 'App Mixer' },
];

/**
 * Clean 2-tier Studio Console Header ("Warm Studio Graphite & Brass"):
 * Tier 1: Brand + 2-tab workspace switch + Master Power + Tray minimize.
 * Tier 2: Symmetrical Hardware Audio I/O Patch Strip (IN -> DSP LIVE -> OUT).
 */
export function HeaderBar({
  inputTerminal,
  devices,
  captureDevices,
  selectedCaptureId,
  selectedDeviceId,
  enabled,
  apoStatus,
  engineStatus,
  autostartEnabled,
  isTauri,
  workspaceView,
  onSelectWorkspaceView,
  onSelectCaptureDevice,
  onSelectDevice,
  onToggleEnabled,
  onToggleAutostart,
  onToggleLowLatency,
  onStartPassthrough,
  onStopPassthrough,
  onHideToTray,
  onStartDrag,
}: HeaderBarProps) {
  const [routingOpen, setRoutingOpen] = useState(false);

  const headerDevices = useMemo(
    () => EngineRoutingHelper.getHeaderOutputDevices(devices),
    [devices],
  );
  const resolvedDeviceId = useMemo(
    () =>
      EngineRoutingHelper.resolveSelectedOutputId(headerDevices, engineStatus, selectedDeviceId),
    [headerDevices, engineStatus, selectedDeviceId],
  );

  const handleDragMouseDown = (event: MouseEvent<HTMLElement>) => {
    if (!isTauri || event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, select, input, a, label')) return;
    event.preventDefault();
    onStartDrag();
  };

  return (
    <header className="studio-header">
      <div
        className="studio-header-bar"
        data-tauri-drag-region
        onMouseDown={handleDragMouseDown}
      >
        {/* Left: Brand Lockup */}
        <div className="studio-header-left">
          <div className="brand-lockup" data-tauri-drag-region>
            <div className="brand-badge" aria-hidden="true" data-tauri-drag-region>
              <AudioWaveform size={16} strokeWidth={2.2} />
            </div>
            <div className="brand-title" data-tauri-drag-region>
              eqWinMusic
            </div>
          </div>
        </div>

        {/* Center: Clean 2-Tab Navigation */}
        <nav className="workspace-nav" role="tablist" aria-label="Primary studio workspace">
          {WORKSPACE_TABS.map((tab) => {
            const isActive = workspaceView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`workspace-pill ${isActive ? 'workspace-pill--active' : ''}`}
                onClick={() => onSelectWorkspaceView(tab.id)}
              >
                {tab.id === 'rack' ? (
                  <Layers size={12} aria-hidden="true" />
                ) : (
                  <Sliders size={12} aria-hidden="true" />
                )}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Right: Master Power & Hide-to-Tray */}
        <div className="studio-header-right">
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label="Toggle global equalizer power"
            className={`power-btn ${enabled ? 'power-btn--active' : ''}`}
            onClick={onToggleEnabled}
          >
            <span className="power-led" aria-hidden="true" />
            <Power size={13} aria-hidden="true" />
            <span>{enabled ? 'ON' : 'OFF'}</span>
          </button>

          {isTauri && (
            <button
              type="button"
              className="icon-btn tray-btn"
              aria-label="Hide window to system tray"
              onClick={onHideToTray}
            >
              <Minimize2 size={13} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Symmetrical IN -> DSP LIVE -> OUT Patch Strip */}
      <AudioIoBar
        inputTerminal={inputTerminal}
        captureDevices={captureDevices}
        selectedCaptureId={selectedCaptureId}
        outputDevices={headerDevices}
        selectedOutputId={resolvedDeviceId}
        apoStatus={apoStatus}
        engineStatus={engineStatus}
        isTauri={isTauri}
        routingOpen={routingOpen}
        onSelectCaptureDevice={onSelectCaptureDevice}
        onSelectOutputDevice={onSelectDevice}
        onToggleRoutingDrawer={() => setRoutingOpen((prev) => !prev)}
      />

      {routingOpen && (
        <ApoStatusBanner
          status={apoStatus}
          engineStatus={engineStatus}
          captureDevices={captureDevices}
          renderDevices={devices}
          autostartEnabled={autostartEnabled}
          isTauri={isTauri}
          onToggleAutostart={onToggleAutostart}
          onToggleLowLatency={onToggleLowLatency}
          onStartPassthrough={onStartPassthrough}
          onStopPassthrough={onStopPassthrough}
        />
      )}
    </header>
  );
}
