import {
  AudioWaveform,
  Bluetooth,
  Headphones,
  Monitor,
  Power,
  Speaker,
  Usb,
  Volume2,
} from 'lucide-react';
import type { AudioDeviceDto, AudioDeviceType } from '../core/models/AudioTypes';

export interface HeaderBarProps {
  readonly devices: readonly AudioDeviceDto[];
  readonly selectedDeviceId: string;
  readonly enabled: boolean;
  readonly onSelectDevice: (deviceId: string) => void;
  readonly onToggleEnabled: () => void;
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
  selectedDeviceId,
  enabled,
  onSelectDevice,
  onToggleEnabled,
}: HeaderBarProps) {
  const activeDevice = devices.find((d) => d.id === selectedDeviceId) ?? devices[0];

  return (
    <header className="header-bar">
      <div className="brand-lockup">
        <div className="brand-badge" aria-hidden="true">
          <AudioWaveform size={17} strokeWidth={2.2} />
        </div>
        <div>
          <div className="brand-title">eqWinMusic</div>
          <div className="brand-sub">System DSP</div>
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
      </div>
    </header>
  );
}
