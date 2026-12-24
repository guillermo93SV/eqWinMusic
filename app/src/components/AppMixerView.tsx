import type { CSSProperties } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import type { AppSessionDto } from '../core/models/AudioTypes';

export interface AppMixerViewProps {
  readonly sessions: readonly AppSessionDto[];
  readonly onChangeVolume: (sessionId: string, volume: number) => void;
  readonly onToggleMute: (sessionId: string, muted: boolean) => void;
}

export function AppMixerView({
  sessions,
  onChangeVolume,
  onToggleMute,
}: AppMixerViewProps) {
  return (
    <section className="hw-card" aria-label="Per-Application Volume Mixer">
      <div className="section-toolbar">
        <span className="section-title">App Volume Mixer ({sessions.length} active)</span>
      </div>

      {sessions.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--text-muted)' }}>
          No active audio applications detected.
        </div>
      ) : (
        <div className="mixer-list scroll-area">
          {sessions.map((session) => {
            const pct = Math.round(session.volume * 100);
            const vuPct = session.muted ? 0 : Math.min(100, Math.round(session.peakLevel * 100));
            const initials = session.name.slice(0, 2).toUpperCase();

            return (
              <div key={session.id} className="mixer-row">
                <div className="mixer-row-top">
                  <div className="mixer-app-meta">
                    <div className="mixer-avatar" aria-hidden="true">
                      {initials}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div className="mixer-app-name">{session.name}</div>
                      <div className="mixer-app-pid mono">PID {session.pid}</div>
                    </div>
                  </div>
                  <span className="value-pill mono">{session.muted ? 'MUTED' : `${pct}%`}</span>
                </div>

                <div className="mixer-controls">
                  <button
                    type="button"
                    className={`icon-btn ${session.muted ? 'icon-btn--danger' : ''}`}
                    aria-label={session.muted ? `Unmute ${session.name}` : `Mute ${session.name}`}
                    onClick={() => onToggleMute(session.id, !session.muted)}
                  >
                    {session.muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
                  </button>

                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={pct}
                    aria-label={`${session.name} volume`}
                    aria-valuetext={`${pct}%`}
                    className={`eq-range ${session.muted ? 'eq-range--muted' : ''}`}
                    style={{ '--slider-progress': `${pct}%` } as CSSProperties}
                    onChange={(e) => onChangeVolume(session.id, Number(e.target.value) / 100)}
                  />

                  <span className="mono" style={{ textAlign: 'right', fontSize: 11, color: 'var(--text-secondary)' }}>
                    {pct}%
                  </span>
                </div>

                <div className="vu-track" aria-hidden="true">
                  <div className="vu-fill" style={{ width: `${vuPct}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
