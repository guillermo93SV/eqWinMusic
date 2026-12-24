import { useMemo, useState, type MouseEvent } from 'react';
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
  readonly autostartEnabled: boolean;
  readonly isTauri: boolean;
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
  autostartEnabled,
  isTauri,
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
    if (target?.closest('button, select, input, a, label')) return;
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

  const isPassthroughActive = Boolean(
    engineStatus?.active && engineStatus.mode === 'passthrough',
  );
  const routeLabel =
    isPassthroughActive && engineStatus
      ? EngineRoutingHelper.formatRouteLabel(engineStatus)
      : null;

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
          <label className="device-select-wrap" title="Physical Output Speaker / Headphones">
            {renderDeviceIcon(activeDevice?.deviceType ?? 'unknown')}
            <select
              className="device-select"
              aria-label="Output audio device"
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
          className={pillClass}
          aria-expanded={routingOpen}
          aria-controls="apo-status-disclosure"
          title={
            pillState.variant === 'sleep'
              ? 'Bluetooth idle sleep active to save battery — wakes instantly on audio'
              : 'Configure live DSP routing & startup settings'
          }
          onClick={() => setRoutingOpen((prev) => !prev)}
        >
          <span className="apo-pill-dot" aria-hidden="true" />
          <span>{pillState.label}</span>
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
