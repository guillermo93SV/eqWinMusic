import { useEffect, useId, useRef } from 'react';
import { AudioWaveform, Cpu, Radio, X } from 'lucide-react';
import type { ApoStatusDto, EngineStatusDto } from '../core/models/AudioTypes';
import { EngineRoutingHelper } from '../core/services/EngineRoutingHelper';

export interface SystemInfoDialogProps {
  readonly open: boolean;
  readonly apoStatus: ApoStatusDto | null;
  readonly engineStatus: EngineStatusDto | null;
  readonly outputDeviceName: string;
  readonly isTauri: boolean;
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

/**
 * Floating native HTML <dialog> modal presenting live Engine & Audio Diagnostics,
 * tucked-away Legacy APO/IPC details, and eqWinMusic Studio Credits.
 */
export function SystemInfoDialog({
  open,
  apoStatus,
  engineStatus,
  outputDeviceName,
  isTauri,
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
              <p className="info-dialog-sub mono">eqWinMusic v0.1.0 · Native Windows Audio Rack</p>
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

        {/* Section 2: Quiet Secondary Legacy APO / IPC Technical Details */}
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

        {/* Section 3: Studio Credits & Signature */}
        <section className="info-credits" aria-label="Studio Credits">
          <div className="info-credits-headline">
            <strong>eqWinMusic</strong> <span className="mono">v0.1.0</span> · Native Windows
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
