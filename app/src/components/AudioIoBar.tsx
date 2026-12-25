import { useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  Bluetooth,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Headphones,
  Monitor,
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
import type { RackNodeState } from '../core/models/SignalRackModel';
import { EngineRoutingHelper } from '../core/services/EngineRoutingHelper';

export interface AudioIoBarProps {
  readonly inputTerminal: RackNodeState;
  readonly captureDevices: readonly CaptureDeviceDto[];
  readonly selectedCaptureId: string;
  readonly outputDevices: readonly AudioDeviceDto[];
  readonly selectedOutputId: string;
  readonly apoStatus: ApoStatusDto | null;
  readonly engineStatus: EngineStatusDto | null;
  readonly isTauri: boolean;
  readonly routingOpen: boolean;
  readonly onSelectCaptureDevice: (captureDeviceId: string) => void;
  readonly onSelectOutputDevice: (outputDeviceId: string) => void;
  readonly onToggleRoutingDrawer: () => void;
}

const VBCABLE_WINGET_CMD = 'winget install VB-Audio.VirtualCable';
const VBCABLE_DOWNLOAD_URL = 'https://vb-audio.com/Cable/';

function renderOutputDeviceIcon(type: AudioDeviceType) {
  switch (type) {
    case 'bluetooth':
      return <Bluetooth size={13} aria-hidden="true" />;
    case 'headphones':
      return <Headphones size={13} aria-hidden="true" />;
    case 'speakers':
      return <Speaker size={13} aria-hidden="true" />;
    case 'hdmi':
      return <Monitor size={13} aria-hidden="true" />;
    case 'usb':
      return <Usb size={13} aria-hidden="true" />;
    default:
      return <Volume2 size={13} aria-hidden="true" />;
  }
}

/**
 * Symmetrical Hardware Audio I/O Patch Strip ("Warm Studio Graphite & Brass"):
 * Connects IN (capture source + live RMS) -> animated patch bridge & live DSP status ->
 * OUT (physical speakers/headphones) in one cohesive bar, plus a clean VB-Cable
 * onboarding notice when running on a new Windows PC without VB-Audio Virtual Cable.
 */
export function AudioIoBar({
  inputTerminal,
  captureDevices,
  selectedCaptureId,
  outputDevices,
  selectedOutputId,
  apoStatus,
  engineStatus,
  isTauri,
  routingOpen,
  onSelectCaptureDevice,
  onSelectOutputDevice,
  onToggleRoutingDrawer,
}: AudioIoBarProps) {
  const [copiedCmd, setCopiedCmd] = useState(false);

  const activeOutput =
    outputDevices.find((d) => d.id === selectedOutputId) ?? outputDevices[0] ?? null;
  const pillState = EngineRoutingHelper.getStatusPillState(engineStatus, apoStatus);
  const pillClass =
    pillState.variant === 'live'
      ? 'io-status-pill io-status-pill--live'
      : pillState.variant === 'sleep'
        ? 'io-status-pill io-status-pill--sleep'
        : 'io-status-pill io-status-pill--standby';

  const hasVirtualCable = captureDevices.some((c) => c.isVirtualCable);
  const showVbCableNotice = isTauri && captureDevices.length > 0 && !hasVirtualCable;
  const signalLive = inputTerminal.hasActivity && pillState.variant === 'live';

  const handleCopyWinget = () => {
    if (navigator.clipboard) {
      void navigator.clipboard.writeText(VBCABLE_WINGET_CMD).then(() => {
        setCopiedCmd(true);
        window.setTimeout(() => setCopiedCmd(false), 1800);
      });
    }
  };

  return (
    <div className="audio-io-wrap">
      <div className="audio-io-bar" role="region" aria-label="Audio Input and Output Routing">
        {/* INPUT JACK */}
        <div
          className={`io-jack io-jack--in ${inputTerminal.hasActivity ? 'io-jack--active' : ''}`}
        >
          <span
            className={`io-jack-led ${inputTerminal.hasActivity ? 'io-jack-led--on' : ''}`}
            aria-hidden="true"
          />
          <span className="io-jack-badge mono">
            <ArrowDownToLine size={11} aria-hidden="true" />
            <span>IN</span>
          </span>

          {captureDevices.length > 0 ? (
            <select
              className="io-select"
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
            <span className="io-fallback-name">{inputTerminal.subtitle}</span>
          )}

          <span className="io-rms-pill mono">{inputTerminal.readout}</span>
        </div>

        {/* CENTER SIGNAL BRIDGE + ENGINE STATUS */}
        <div className="io-bridge">
          <span
            className={`io-wire ${signalLive ? 'io-wire--live' : ''}`}
            aria-hidden="true"
          />
          <button
            type="button"
            className={pillClass}
            aria-expanded={routingOpen}
            aria-controls="apo-status-disclosure"
            aria-label="Configure live DSP routing and Windows startup settings"
            onClick={onToggleRoutingDrawer}
          >
            <span className="apo-pill-dot" aria-hidden="true" />
            <span>{pillState.label}</span>
            {routingOpen ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
          </button>
          <span
            className={`io-wire io-wire--out ${signalLive ? 'io-wire--live' : ''}`}
            aria-hidden="true"
          />
        </div>

        {/* OUTPUT JACK */}
        <div className="io-jack io-jack--out">
          <span className="io-jack-badge io-jack-badge--out mono">
            {renderOutputDeviceIcon(activeOutput?.deviceType ?? 'unknown')}
            <span>OUT</span>
          </span>

          <select
            className="io-select"
            aria-label="Physical output audio device"
            value={selectedOutputId}
            onChange={(e) => onSelectOutputDevice(e.target.value)}
          >
            {outputDevices.map((device) => (
              <option key={device.id} value={device.id}>
                {device.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* First-run VB-Cable dependency notice on fresh Windows PCs */}
      {showVbCableNotice && (
        <div className="vbcable-notice" role="status">
          <div className="vbcable-notice-copy">
            <AlertTriangle size={14} className="vbcable-notice-icon" aria-hidden="true" />
            <span>
              <strong>VB-Audio Virtual Cable required</strong> for system-wide Windows audio
              processing. Install it free via{' '}
              <code className="mono">{VBCABLE_WINGET_CMD}</code> or download from VB-Audio.
            </span>
          </div>
          <div className="vbcable-notice-actions">
            <button
              type="button"
              className="mini-badge-btn"
              onClick={handleCopyWinget}
              aria-label="Copy winget install command for VB-Audio Virtual Cable"
            >
              {copiedCmd ? <Check size={11} aria-hidden="true" /> : <Copy size={11} aria-hidden="true" />}
              <span>{copiedCmd ? 'Copied' : 'Copy winget'}</span>
            </button>
            <a
              className="mini-badge-btn mini-badge-btn--active"
              href={VBCABLE_DOWNLOAD_URL}
              target="_blank"
              rel="noreferrer"
            >
              <ExternalLink size={11} aria-hidden="true" />
              <span>Download VB-Cable</span>
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
