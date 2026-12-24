import { useState, type MouseEvent } from 'react';
import {
  AudioWaveform,
  Bluetooth,
  ChevronDown,
  ChevronUp,
  Headphones,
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

export interface HeaderBarProps {
  readonly devices: readonly AudioDeviceDto[];
  readonly captureDevices: readonly CaptureDeviceDto[];
  readonly selectedDeviceId: string;
  readonly enabled: boolean;
  readonly apoStatus: ApoStatusDto | null;
  readonly engineStatus: EngineStatusDto | null;
  readonly isTauri: boolean;
  readonly onSelectDevice: (deviceId: string) => void;
  readonly onToggleEnabled: () => void;
  readonly onStartPassthrough: (
    captureDeviceId: string | null,
    renderDeviceId: string | null,
  ) => Promise<void>;
  readonly onStopPassthrough: () => Promise<void>;
  readonly onHideToTray: () => void;
  readonly onStartDrag: () => void;
}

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

export function HeaderBar({
  devices,
  captureDevices,
  selectedDeviceId,
  enabled,
  apoStatus,
  engineStatus,
  isTauri,
  onSelectDevice,
  onToggleEnabled,
  onStartPassthrough,
  onStopPassthrough,
  onHideToTray,
  onStartDrag,
}: HeaderBarProps) {
  const [routingOpen, setRoutingOpen] = useState(false);
  const activeDevice = devices.find((d) => d.id === selectedDeviceId) ?? devices[0];

  const handleDragMouseDown = (event: MouseEvent<HTMLElement>) => {
    if (!isTauri || event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, select, input, a, label')) return;
    event.preventDefault();
    onStartDrag();
  };

  const isPassthroughLive = Boolean(engineStatus?.active && engineStatus.mode === 'passthrough');
  const isApoLive = Boolean(apoStatus?.activeOnDefaultDevice && apoStatus.telemetryActive);
  const isEngineLive = isPassthroughLive || isApoLive;

  const pillLabel = isPassthroughLive
    ? 'DSP Live · Pass-Through'
    : isApoLive
      ? 'APO Active'
      : 'DSP Standby';
  const routeLabel =
    isPassthroughLive && engineStatus ? EngineRoutingHelper.formatRouteLabel(engineStatus) : null;

  return (
    <header className="header-stack">
      <div
        className="header-bar header-bar--draggable"
        data-tauri-drag-region
        onMouseDown={handleDragMouseDown}
      >
        <div className="brand-lockup" data-tauri-drag-region>
          <div className="brand-badge" aria-hidden="true" data-tauri-drag-region>
            <AudioWaveform size={17} strokeWidth={2.2} />
          </div>
          <div data-tauri-drag-region>
            <div className="brand-title" data-tauri-drag-region>
              eqWinMusic
            </div>
            <div className="brand-sub" data-tauri-drag-region>
              System DSP
            </div>
          </div>
        </div>

        <div className="header-controls">
          <label className="device-select-wrap" title="Output Audio Device">
            {renderDeviceIcon(activeDevice?.deviceType ?? 'unknown')}
            <select
              className="device-select"
              aria-label="Output audio device"
              value={selectedDeviceId}
              onChange={(e) => onSelectDevice(e.target.value)}
            >
              {devices.map((device) => (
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
              aria-label="Minimize to system tray"
              title="Hide to system tray"
              onClick={onHideToTray}
            >
              <Minimize2 size={13} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <div
        className="header-status-strip header-bar--draggable"
        data-tauri-drag-region
        onMouseDown={handleDragMouseDown}
      >
        <button
          type="button"
          className={`apo-pill ${isEngineLive ? 'apo-pill--active' : 'apo-pill--standby'}`}
          aria-expanded={routingOpen}
          aria-controls="apo-status-disclosure"
          onClick={() => setRoutingOpen((prev) => !prev)}
        >
          <span className="apo-pill-dot" aria-hidden="true" />
          <span>{pillLabel}</span>
          {routingOpen ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
        </button>

        <span className="drag-hint mono" data-tauri-drag-region title={routeLabel ?? undefined}>
          {routeLabel ?? (isTauri ? 'Click pill to route DSP' : 'Browser preview')}
        </span>
      </div>

      {routingOpen && (
        <ApoStatusBanner
          status={apoStatus}
          engineStatus={engineStatus}
          captureDevices={captureDevices}
          renderDevices={devices}
          isTauri={isTauri}
          onStartPassthrough={onStartPassthrough}
          onStopPassthrough={onStopPassthrough}
        />
      )}
    </header>
  );
}
