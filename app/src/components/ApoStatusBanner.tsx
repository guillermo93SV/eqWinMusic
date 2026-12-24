import { useState } from 'react';
import { Check, Copy, Cpu, Terminal } from 'lucide-react';
import type { ApoStatusDto } from '../core/models/AudioTypes';

export interface ApoStatusBannerProps {
  readonly status: ApoStatusDto;
  readonly isTauri: boolean;
}

const INSTALL_CMD = 'eqwin_apo_ctl install';

export function ApoStatusBanner({ status, isTauri }: ApoStatusBannerProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(INSTALL_CMD);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  const ipcLabel =
    status.sharedMemoryMode === 'global'
      ? 'Global\\ (System)'
      : status.sharedMemoryMode === 'local'
        ? 'Local\\ (Session)'
        : 'In-Memory';

  return (
    <div id="apo-status-disclosure" className="apo-banner" role="region" aria-label="APO Engine Details">
      <div className="apo-banner-grid mono">
        <div className="apo-stat">
          <span className="apo-stat-label">Engine</span>
          <span className={status.activeOnDefaultDevice ? 'apo-stat-ok' : 'apo-stat-warn'}>
            {status.activeOnDefaultDevice ? 'GFX APO Active' : isTauri ? 'WASAPI Loopback' : 'Preview Mock'}
          </span>
        </div>
        <div className="apo-stat">
          <span className="apo-stat-label">IPC Mode</span>
          <span>{ipcLabel}</span>
        </div>
        <div className="apo-stat">
          <span className="apo-stat-label">Sample Rate</span>
          <span>{(status.sampleRateHz / 1000).toFixed(1)} kHz</span>
        </div>
        <div className="apo-stat">
          <span className="apo-stat-label">APO DLL</span>
          <span>{status.dllRegistered ? 'Registered' : 'Not Installed'}</span>
        </div>
      </div>

      {!status.activeOnDefaultDevice && (
        <div className="apo-install-hint">
          <div className="apo-install-text">
            <Cpu size={12} aria-hidden="true" />
            <span>Enable system-wide low-latency DSP via elevated terminal:</span>
          </div>
          <div className="apo-cmd-row">
            <code className="apo-cmd mono">
              <Terminal size={11} aria-hidden="true" />
              {INSTALL_CMD}
            </code>
            <button
              type="button"
              className="mini-badge-btn"
              onClick={() => void handleCopy()}
              aria-label="Copy APO install command"
            >
              {copied ? <Check size={11} /> : <Copy size={11} />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
