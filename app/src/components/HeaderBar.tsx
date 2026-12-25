import { useMemo, useState, type MouseEvent } from 'react';
import {
  AppWindow,
  AudioWaveform,
  Bluetooth,
  BookmarkCheck,
  ChevronDown,
  ChevronUp,
  Headphones,
  Layers,
  Minimize2,
  Monitor,
  Power,
  Speaker,
  Usb,
  Volume2,
} from 'lucide-react';
import type {
  ApoStatusDto,
  AudioDeviceDto,
  AudioDeviceType,
  CaptureDeviceDto,
  EngineStatusDto,
} from '../core/models/AudioTypes';
import { EngineRoutingHelper } from '../core/services/EngineRoutingHelper';
import { ApoStatusBanner } from './ApoStatusBanner';

export type WorkspaceView = 'rack' | 'mixer' | 'presets';

export interface HeaderBarProps {
  readonly devices: readonly AudioDeviceDto[];
  readonly captureDevices: readonly CaptureDeviceDto[];
  readonly selectedDeviceId: string;
  readonly enabled: boolean;
  readonly apoStatus: ApoStatusDto | null;
  readonly engineStatus: EngineStatusDto | null;
  readonly autostartEnabled: boolean;
  readonly isTauri: boolean;
  readonly workspaceView: WorkspaceView;
  readonly onSelectWorkspaceView: (view: WorkspaceView) => void;
  readonly onSelectDevice: (deviceId: string) => void;
  readonly onToggleEnabled: () => void;
  readonly onToggleAutostart: (enabled: boolean) => Promise<void>;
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
  { id: 'presets', label: 'Presets & AutoEQ' },
];

function renderDeviceIcon(type: AudioDeviceType) {
  switch (type) {
    case 'bluetooth':
      return <Bluetooth size={14} aria-hidden="true" />;
    case 'headphones':
      return <Headphones size={14} aria-hidden="true" />;
    case 'speakers':
      return <Speaker size={14} aria-hidden="true" />;
    case 'hdmi':
      return <Monitor size={14} aria-hidden="true" />;
    case 'usb':
      return <Usb size={14} aria-hidden="true" />;
    default:
      return <Volume2 size={14} aria-hidden="true" />;
  }
}

function renderWorkspaceIcon(id: WorkspaceView) {
  switch (id) {
    case 'rack':
      return <Layers size={13} aria-hidden="true" />;
    case 'mixer':
      return <AppWindow size={13} aria-hidden="true" />;
    case 'presets':
      return <BookmarkCheck size={13} aria-hidden="true" />;
  }
}

export function HeaderBar({
  devices,
  captureDevices,
  selectedDeviceId,
  enabled,
  apoStatus,
  engineStatus,
  autostartEnabled,
  isTauri,
  workspaceView,
  onSelectWorkspaceView,
  onSelectDevice,
  onToggleEnabled,
  onToggleAutostart,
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
    () => EngineRoutingHelper.resolveSelectedOutputId(headerDevices, engineStatus, selectedDeviceId),
    [headerDevices, engineStatus, selectedDeviceId],
  );
  const activeDevice = headerDevices.find((d) => d.id === resolvedDeviceId) ?? headerDevices[0];

  const handleDragMouseDown = (event: MouseEvent<HTMLElement>) => {
    if (!isTauri || event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, select, input, a, label, nav')) return;
    event.preventDefault();
    onStartDrag();
  };

  const pillState = EngineRoutingHelper.getStatusPillState(engineStatus, apoStatus);
  const pillClass =
    pillState.variant === 'live'
      ? 'apo-pill apo-pill--active'
      : pillState.variant === 'sleep'
        ? 'apo-pill apo-pill--sleep'
        : 'apo-pill apo-pill--standby';

  return (
    <header className="studio-header-stack">
      <div className="studio-header-bar" onMouseDown={handleDragMouseDown}>
        {/* Left: Brand Lockup + Live Routing Status Pill */}
        <div className="studio-header-left">
          <div className="brand-lockup">
            <div className="brand-badge" aria-hidden="true">
              <AudioWaveform size={16} strokeWidth={2.2} />
            </div>
            <span className="brand-title">eqWinMusic</span>
          </div>

          <button
            type="button"
            className={pillClass}
            aria-expanded={routingOpen}
            aria-controls="apo-status-disclosure"
            aria-label={`DSP routing status: ${pillState.label}. Open routing settings`}
            onClick={() => setRoutingOpen((prev) => !prev)}
          >
            <span className="apo-pill-dot" aria-hidden="true" />
            <span>{pillState.label}</span>
            {routingOpen ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
          </button>
        </div>

        {/* Center: Top-level Workspace Navigation Pills */}
        <nav className="workspace-nav" role="tablist" aria-label="Workspace views">
          {WORKSPACE_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={workspaceView === tab.id}
              className={`workspace-pill ${
                workspaceView === tab.id ? 'workspace-pill--active' : ''
              }`}
              onClick={() => onSelectWorkspaceView(tab.id)}
            >
              {renderWorkspaceIcon(tab.id)}
              <span>{tab.label}</span>
            </button>
          ))}
        </nav>

        {/* Right: Output Device Dropdown + Global Power + Hide to Tray */}
        <div className="studio-header-right">
          <label className="device-select-wrap">
            {renderDeviceIcon(activeDevice?.deviceType ?? 'unknown')}
            <select
              className="device-select"
              aria-label="Physical output audio device"
              value={resolvedDeviceId}
              onChange={(e) => onSelectDevice(e.target.value)}
            >
              {headerDevices.map((device) => (
                <option key={device.id} value={device.id}>
                  {device.name}
                </option>
              ))}
            </select>
          </label>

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

      {routingOpen && (
        <ApoStatusBanner
          status={apoStatus}
          engineStatus={engineStatus}
          captureDevices={captureDevices}
          renderDevices={devices}
          autostartEnabled={autostartEnabled}
          isTauri={isTauri}
          onToggleAutostart={onToggleAutostart}
          onStartPassthrough={onStartPassthrough}
          onStopPassthrough={onStopPassthrough}
        />
      )}
    </header>
  );
}
