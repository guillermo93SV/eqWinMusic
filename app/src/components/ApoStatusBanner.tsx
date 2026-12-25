import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, Play, Square } from 'lucide-react';
import type {
  ApoStatusDto,
  AudioDeviceDto,
  CaptureDeviceDto,
  EngineStatusDto,
} from '../core/models/AudioTypes';
import { EngineRoutingHelper } from '../core/services/EngineRoutingHelper';

export interface ApoStatusBannerProps {
  readonly status: ApoStatusDto | null;
  readonly engineStatus: EngineStatusDto | null;
  readonly captureDevices: readonly CaptureDeviceDto[];
  readonly renderDevices: readonly AudioDeviceDto[];
  readonly autostartEnabled: boolean;
  readonly isTauri: boolean;
  readonly onToggleAutostart: (enabled: boolean) => Promise<void>;
  readonly onToggleLowLatency: (enabled: boolean) => Promise<void>;
  readonly onStartPassthrough: (
    captureDeviceId: string | null,
    renderDeviceId: string | null,
  ) => Promise<void>;
  readonly onStopPassthrough: () => Promise<void>;
}

/**
 * Live DSP Engine Routing & Startup Settings drawer allowing users to route
 * Virtual Cable capture through eqWinMusic's real-time WASAPI Pass-Through DSP
 * to physical speakers and toggle Start with Windows.
 */
export function ApoStatusBanner({
  status,
  engineStatus,
  captureDevices,
  renderDevices,
  autostartEnabled,
  isTauri,
  onToggleAutostart,
  onToggleLowLatency,
  onStartPassthrough,
  onStopPassthrough,
}: ApoStatusBannerProps) {
  const physicalOutputs = useMemo(
    () => EngineRoutingHelper.filterPhysicalRenderDevices(renderDevices),
    [renderDevices],
  );

  const defaultCapture = useMemo(
    () => EngineRoutingHelper.pickDefaultCaptureDevice(captureDevices),
    [captureDevices],
  );
  const defaultRender = useMemo(
    () => EngineRoutingHelper.pickDefaultPhysicalRenderDevice(physicalOutputs),
    [physicalOutputs],
  );

  const [selectedCaptureId, setSelectedCaptureId] = useState<string>(
    engineStatus?.captureDeviceId ?? defaultCapture?.id ?? '',
  );
  const [selectedRenderId, setSelectedRenderId] = useState<string>(
    engineStatus?.renderDeviceId ?? defaultRender?.id ?? '',
  );
  const [busy, setBusy] = useState(false);
  const [autostartBusy, setAutostartBusy] = useState(false);
  const [lowLatencyBusy, setLowLatencyBusy] = useState(false);

  useEffect(() => {
    if (!selectedCaptureId && defaultCapture) {
      setSelectedCaptureId(defaultCapture.id);
    }
  }, [selectedCaptureId, defaultCapture]);

  useEffect(() => {
    if (engineStatus?.renderDeviceId) {
      setSelectedRenderId(engineStatus.renderDeviceId);
    } else if (!selectedRenderId && defaultRender) {
      setSelectedRenderId(defaultRender.id);
    }
  }, [engineStatus?.renderDeviceId, selectedRenderId, defaultRender]);

  const isPassthroughRunning = Boolean(
    engineStatus?.active && engineStatus.mode === 'passthrough',
  );
  const hasVirtualCable = captureDevices.some((c) => c.isVirtualCable);
  const sampleRateKhz = (
    (engineStatus?.sampleRateHz ?? status?.sampleRateHz ?? 48000) / 1000
  ).toFixed(1);

  const handleToggleEngine = async () => {
    setBusy(true);
    try {
      if (isPassthroughRunning) {
        await onStopPassthrough();
      } else {
        await onStartPassthrough(selectedCaptureId || null, selectedRenderId || null);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAutostartClick = async () => {
    setAutostartBusy(true);
    try {
      await onToggleAutostart(!autostartEnabled);
    } finally {
      setAutostartBusy(false);
    }
  };

  const lowLatencyEnabled = Boolean(engineStatus?.lowLatencyMode);
  const latencyMs = engineStatus?.latencyMs ?? (lowLatencyEnabled ? 6.0 : 20.0);

  const handleLowLatencyClick = async () => {
    setLowLatencyBusy(true);
    try {
      await onToggleLowLatency(!lowLatencyEnabled);
    } finally {
      setLowLatencyBusy(false);
    }
  };

  return (
    <div
      id="apo-status-disclosure"
      className="apo-banner"
      role="region"
      aria-label="Live DSP Engine Routing and Settings"
    >
      <div className="routing-head">
        <span className="routing-title">Live WASAPI Pass-Through Routing</span>
        <span className="mono routing-rate">{sampleRateKhz} kHz · 32-bit</span>
      </div>

      <div className="routing-grid">
        <label className="routing-field">
          <span className="apo-stat-label">Capture Input (Virtual Cable)</span>
          <select
            className="inspector-select routing-select"
            aria-label="Pass-Through capture input device"
            value={selectedCaptureId}
            disabled={isPassthroughRunning || busy}
            onChange={(e) => setSelectedCaptureId(e.target.value)}
          >
            {captureDevices.length === 0 ? (
              <option value="">No capture devices detected</option>
            ) : (
              captureDevices.map((dev) => (
                <option key={dev.id} value={dev.id}>
                  {dev.isVirtualCable ? `★ ${dev.name}` : dev.name}
                </option>
              ))
            )}
          </select>
        </label>

        <span className="routing-arrow" aria-hidden="true">
          <ArrowRight size={13} />
        </span>

        <label className="routing-field">
          <span className="apo-stat-label">Physical Output Target</span>
          <select
            className="inspector-select routing-select"
            aria-label="Pass-Through physical output device"
            value={selectedRenderId}
            disabled={isPassthroughRunning || busy}
            onChange={(e) => setSelectedRenderId(e.target.value)}
          >
            {physicalOutputs.length === 0 ? (
              <option value="">No physical speakers detected</option>
            ) : (
              physicalOutputs.map((dev) => (
                <option key={dev.id} value={dev.id}>
                  {dev.name}
                </option>
              ))
            )}
          </select>
        </label>
      </div>

      <div className="routing-actions">
        <button
          type="button"
          className={`engine-toggle-btn ${
            isPassthroughRunning ? 'engine-toggle-btn--stop' : 'engine-toggle-btn--start'
          }`}
          disabled={busy || (!isPassthroughRunning && physicalOutputs.length === 0)}
          onClick={() => void handleToggleEngine()}
        >
          {isPassthroughRunning ? <Square size={11} /> : <Play size={11} />}
          <span>
            {busy ? 'Applying…' : isPassthroughRunning ? 'Stop Live EQ' : 'Start Live EQ'}
          </span>
        </button>

        <span className="routing-setup-note">
          Set Windows output to <strong>CABLE Input</strong> and target your speakers (e.g.{' '}
          <strong>HT-S40R</strong>).
        </span>
      </div>

      <div className="setting-switch-row">
        <div className="setting-switch-copy">
          <span id="autostart-label" className="setting-switch-title">
            Start with Windows
          </span>
          <span className="setting-switch-sub">
            Restores your speakers automatically on exit
          </span>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={autostartEnabled}
          aria-labelledby="autostart-label"
          disabled={autostartBusy}
          className={`toggle-switch ${autostartEnabled ? 'toggle-switch--on' : ''}`}
          onClick={() => void handleAutostartClick()}
        >
          <span className="toggle-switch-knob" aria-hidden="true" />
        </button>
      </div>

      <div className="setting-switch-row">
        <div className="setting-switch-copy">
          <span id="low-latency-label" className="setting-switch-title">
            Low-Latency Mode (USB Interface / Mixer)
          </span>
          <span className="setting-switch-sub mono">
            Buffer latency ~{latencyMs.toFixed(1)} ms ·{' '}
            {lowLatencyEnabled ? 'Ultra-responsive monitoring' : 'Standard glitch-safe buffer'}
          </span>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={lowLatencyEnabled}
          aria-labelledby="low-latency-label"
          disabled={lowLatencyBusy}
          className={`toggle-switch ${lowLatencyEnabled ? 'toggle-switch--on' : ''}`}
          onClick={() => void handleLowLatencyClick()}
        >
          <span className="toggle-switch-knob" aria-hidden="true" />
        </button>
      </div>

      {(engineStatus?.lastError || (!hasVirtualCable && isTauri)) && (
        <div className="routing-error" role="alert">
          <AlertTriangle size={13} aria-hidden="true" style={{ flexShrink: 0, marginTop: 1 }} />
          <span>
            {engineStatus?.lastError ??
              'VB-Cable not detected yet. Install VB-Audio Virtual Cable, set Windows output to CABLE Input, and pick your physical speakers above.'}
          </span>
        </div>
      )}
    </div>
  );
}
