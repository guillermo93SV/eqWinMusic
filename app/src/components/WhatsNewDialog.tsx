import { useEffect, useId, useRef } from 'react';
import { DownloadCloud, Sparkles, X } from 'lucide-react';
import type { ReleaseEntry } from '../core/services/ReleaseNotesService';

export type WhatsNewModalMode = 'whats-new' | 'update-available';

export interface WhatsNewDialogProps {
  readonly open: boolean;
  readonly mode: WhatsNewModalMode;
  readonly entry: ReleaseEntry;
  readonly remoteVersion?: string;
  readonly remoteBullets?: readonly string[];
  readonly installing: boolean;
  readonly progressPct: number | null;
  readonly onInstallUpdate?: () => void;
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
 * Floating Warm Studio Graphite & Brass <dialog> pop-up presenting either:
 * - "What's New" highlights right after updating to a new release, or
 * - Live GitHub Release notes + 1-click "Update & Restart" when a newer release is available.
 */
export function WhatsNewDialog({
  open,
  mode,
  entry,
  remoteVersion,
  remoteBullets = [],
  installing,
  progressPct,
  onInstallUpdate,
  onClose,
}: WhatsNewDialogProps) {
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

  const isUpdatePrompt = mode === 'update-available' && Boolean(remoteVersion);
  const displayVersion = isUpdatePrompt ? remoteVersion : entry.version;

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
              {isUpdatePrompt ? (
                <DownloadCloud size={15} strokeWidth={2.2} />
              ) : (
                <Sparkles size={15} strokeWidth={2.2} />
              )}
            </span>
            <div>
              <h1 id={titleId} className="info-dialog-title">
                {isUpdatePrompt
                  ? `Nueva versión v${displayVersion} disponible`
                  : `Novedades en eqWinMusic v${displayVersion}`}
              </h1>
              <p className="info-dialog-sub mono">
                {isUpdatePrompt
                  ? 'Actualización oficial firmada desde GitHub Releases'
                  : `${entry.headline} · ${entry.date}`}
              </p>
            </div>
          </div>

          <button
            type="button"
            className="icon-btn icon-btn--sm"
            aria-label="Cerrar ventana de novedades"
            onClick={() => dialogRef.current?.close()}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>

        <section className="info-section" aria-label="Release highlights">
          {isUpdatePrompt && remoteBullets.length > 0 ? (
            <ul className="whats-new-remote-list">
              {remoteBullets.map((line, index) => (
                <li key={index}>{line}</li>
              ))}
            </ul>
          ) : (
            <div className="whats-new-list">
              {entry.highlights.map((item) => (
                <div key={item.title} className="whats-new-item">
                  <div className="whats-new-item-head">
                    <span className={`whats-new-tag whats-new-tag--${item.category.toLowerCase()}`}>
                      {item.category}
                    </span>
                    <strong>{item.title}</strong>
                  </div>
                  <p className="whats-new-item-detail">{item.detail}</p>
                </div>
              ))}
            </div>
          )}
        </section>

        {isUpdatePrompt && installing && progressPct !== null && (
          <div className="whats-new-progress">
            <div className="whats-new-progress-label mono">
              <span>Descargando paquete firmado…</span>
              <span>{progressPct}%</span>
            </div>
            <div className="update-progress-track" aria-hidden="true">
              <div className="update-progress-fill" style={{ width: `${progressPct}%` }} />
            </div>
          </div>
        )}

        <div className="whats-new-footer">
          {isUpdatePrompt ? (
            <>
              <button
                type="button"
                className="mini-badge-btn"
                disabled={installing}
                onClick={() => dialogRef.current?.close()}
              >
                Más tarde
              </button>
              <button
                type="button"
                className="mini-badge-btn mini-badge-btn--active"
                disabled={installing || !onInstallUpdate}
                autoFocus
                onClick={onInstallUpdate}
              >
                <DownloadCloud size={12} aria-hidden="true" />
                <span>{installing ? 'Actualizando…' : 'Actualizar y reiniciar'}</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              className="mini-badge-btn mini-badge-btn--active"
              autoFocus
              onClick={() => dialogRef.current?.close()}
            >
              ¡Entendido!
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}
