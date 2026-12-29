import { useEffect, useId, useRef } from 'react';
import { AudioWaveform, Cpu, DownloadCloud, Keyboard, Radio, RefreshCw, Sparkles, X } from 'lucide-react';
import type { ApoStatusDto, EngineStatusDto } from '../core/models/AudioTypes';
import { EngineRoutingHelper } from '../core/services/EngineRoutingHelper';
import { APP_VERSION, type UpdateCheckResult } from '../core/services/UpdateService';

export interface SystemInfoDialogProps {
  readonly open: boolean;
  readonly apoStatus: ApoStatusDto | null;
  readonly engineStatus: EngineStatusDto | null;
  readonly outputDeviceName: string;
  readonly isTauri: boolean;
  readonly updateState: {
    readonly checking: boolean;
    readonly installing: boolean;
    readonly progressPct: number | null;
    readonly result: UpdateCheckResult | null;
  };
  readonly onCheckForUpdates: () => void;
  readonly onInstallUpdate: () => void;
  readonly onOpenWhatsNew: () => void;
  readonly onClose: () => void;
}

function isPointerOutsideDialog(event: PointerEvent, dialog: HTMLDialogElement): boolean {
  const rect = dialog.getBoundingClientRect();
  return (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  );
}

const GLOBAL_HOTKEYS: readonly { readonly keys: string; readonly action: string }[] = [
  { keys: 'Ctrl + Alt + E', action: 'Master Bypass ON/OFF' },
  { keys: 'Ctrl + Alt + B', action: 'Toggle Epicenter Bass' },
  { keys: 'Ctrl + Alt + W', action: 'Show / Hide Window' },
];

/**
 * Floating native HTML <dialog> modal presenting live Engine & Audio Diagnostics,
 * Global Hotkeys, Update Checker, tucked-away Legacy APO/IPC details, and Studio Credits.
 */
export function SystemInfoDialog({
  open,
  apoStatus,
  engineStatus,
  outputDeviceName,
  isTauri,
  updateState,
  onCheckForUpdates,
  onInstallUpdate,
  onOpenWhatsNew,
  onClose,
}: SystemInfoDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Progressive fallback for click-outside when native <dialog closedby="any"> is unavailable
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;

    let pressedOutside = false;
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isPointerOutsideDialog(e, dialog);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isPointerOutsideDialog(e, dialog)) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  const sampleRateHz = engineStatus?.sampleRateHz ?? apoStatus?.sampleRateHz ?? 48000;
  const sampleRateKhz = (sampleRateHz / 1000).toFixed(1);
  const hzPerBin = (sampleRateHz / 4096).toFixed(1);
  const lowLatency = Boolean(engineStatus?.lowLatencyMode);
  const latencyMs = engineStatus?.latencyMs ?? (lowLatency ? 6.0 : 20.0);

  const engineModeLabel =
    engineStatus?.active && engineStatus.mode === 'passthrough'
      ? 'WASAPI Pass-Through · 32-bit Float'
      : apoStatus?.activeOnDefaultDevice && apoStatus.telemetryActive
        ? 'GFX APO · Real-Time Engine'
        : isTauri
          ? 'WASAPI Standby · Loopback Telemetry'
          : 'Browser Preview (Mock Gateway)';

  const activeRouteLabel =
    engineStatus?.active && engineStatus.mode === 'passthrough'
      ? EngineRoutingHelper.formatRouteLabel(engineStatus)
      : outputDeviceName || 'System Default Output';

  const sleepStatusLabel = engineStatus?.idleStandby
    ? 'Idle Sleep Active (Battery Saver)'
    : engineStatus?.active
      ? 'Awake · Streaming Live'
      : 'Standby';

  const { checking, installing, progressPct, result } = updateState;
  const updateStatusLabel = installing
    ? progressPct !== null
      ? `Downloading ${progressPct}%…`
      : 'Downloading update…'
    : checking
      ? 'Checking…'
      : result?.available && result.version
        ? `v${result.version} ready`
        : result?.error
          ? 'Offline · Try again later'
          : `Up to date (v${APP_VERSION})`;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="studio-info-dialog"
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={() => {
        if (dialogRef.current) {
          dialogRef.current.returnValue = '';
        }
        onClose();
      }}
    >
      <div className="info-dialog-surface">
        <div className="info-dialog-header">
          <div className="info-dialog-brand">
            <span className="brand-badge" aria-hidden="true">
              <AudioWaveform size={15} strokeWidth={2.2} />
            </span>
            <div>
              <h1 id={titleId} className="info-dialog-title">
                About &amp; Technical Diagnostics
              </h1>
              <p className="info-dialog-sub mono">
                eqWinMusic v{APP_VERSION} · Native Windows Audio Rack
              </p>
            </div>
          </div>

          <button
            type="button"
            className="icon-btn icon-btn--sm"
            aria-label="Close diagnostics dialog"
            autoFocus
            onClick={() => dialogRef.current?.close()}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>

        {/* Section 1: Engine & Audio Diagnostics */}
        <section className="info-section" aria-label="Engine and Audio Diagnostics">
          <div className="info-section-title">
            <Radio size={12} aria-hidden="true" />
            <span>Engine &amp; Audio Diagnostics</span>
          </div>

          <dl className="info-kv-grid mono">
            <div className="info-kv-row">
              <dt>Engine Mode</dt>
              <dd>{engineModeLabel}</dd>
            </div>
            <div className="info-kv-row">
              <dt>Active Route</dt>
              <dd>{activeRouteLabel}</dd>
            </div>
            <div className="info-kv-row">
              <dt>Measured Latency</dt>
              <dd>
                ~{latencyMs.toFixed(1)} ms ({lowLatency ? 'Low-Latency' : 'Standard'})
              </dd>
            </div>
            <div className="info-kv-row">
              <dt>Sample Rate</dt>
              <dd>{sampleRateKhz} kHz · 32-bit Float</dd>
            </div>
            <div className="info-kv-row">
              <dt>FFT Resolution</dt>
              <dd>4096-pt · {hzPerBin} Hz/bin</dd>
            </div>
            <div className="info-kv-row">
              <dt>Bluetooth Sleep</dt>
              <dd>{sleepStatusLabel}</dd>
            </div>
          </dl>
        </section>

        {/* Section 2: Global Hotkeys Reference */}
        <section className="info-section" aria-label="Global Keyboard Shortcuts">
          <div className="info-section-title">
            <Keyboard size={12} aria-hidden="true" />
            <span>Global Hotkeys</span>
          </div>
          <div className="info-hotkeys-list">
            {GLOBAL_HOTKEYS.map((hk) => (
              <div key={hk.keys} className="info-hotkey-row">
                <kbd className="info-kbd mono">{hk.keys}</kbd>
                <span>{hk.action}</span>
              </div>
            ))}
          </div>
        </section>

        {/* Section 3: Software Updates */}
        <div className="info-update-row">
          <div className="info-update-copy">
            <span className="info-update-title">Software Updates</span>
            <span className="info-update-status mono">{updateStatusLabel}</span>
          </div>

          <div className="info-update-actions">
            <button
              type="button"
              className="mini-badge-btn"
              onClick={onOpenWhatsNew}
            >
              <Sparkles size={11} aria-hidden="true" />
              <span>Novedades</span>
            </button>

            {result?.available && result.install ? (
              <button
                type="button"
                className="mini-badge-btn mini-badge-btn--active"
                disabled={installing}
                onClick={onInstallUpdate}
              >
                <DownloadCloud size={11} aria-hidden="true" />
                <span>{installing ? 'Installing…' : 'Update & Restart'}</span>
              </button>
            ) : (
              <button
                type="button"
                className="mini-badge-btn"
                disabled={checking || installing}
                onClick={onCheckForUpdates}
              >
                <RefreshCw size={11} aria-hidden="true" />
                <span>Check for Updates</span>
              </button>
            )}
          </div>
        </div>

        {/* Section 4: Quiet Secondary Legacy APO / IPC Technical Details */}
        {apoStatus && (
          <details className="info-legacy-details">
            <summary className="info-legacy-summary">
              <Cpu size={11} aria-hidden="true" />
              <span>Legacy GFX APO &amp; IPC Telemetry</span>
            </summary>
            <div className="info-legacy-grid mono">
              <span>
                APO:{' '}
                {apoStatus.activeOnDefaultDevice && apoStatus.telemetryActive
                  ? 'Active'
                  : 'Standby'}
              </span>
              <span>IPC: {apoStatus.sharedMemoryMode.toUpperCase()}</span>
              <span>DLL: {apoStatus.dllRegistered ? 'Registered' : 'Not Installed'}</span>
            </div>
          </details>
        )}

        {/* Section 5: Studio Credits & Signature */}
        <section className="info-credits" aria-label="Studio Credits">
          <div className="info-credits-headline">
            <strong>eqWinMusic</strong> <span className="mono">v{APP_VERSION}</span> · Native Windows
            Studio Audio Rack <span className="info-credits-license">(MIT Open Source)</span>
          </div>
          <div className="info-credits-line">
            <span className="info-credits-role">Created &amp; Directed by</span>
            <strong>Guillermo Melendez</strong>
          </div>
          <div className="info-credits-line">
            <span className="info-credits-role">Co-Engineered with</span>
            <span>
              <strong>Antigravity</strong>{' '}
              <em className="info-credits-note">(AI Engineering Agent)</em>
            </span>
          </div>
        </section>
      </div>
    </dialog>
  );
}
