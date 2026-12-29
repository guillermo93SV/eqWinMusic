export interface ReleaseHighlight {
  readonly category: 'Audio' | 'Stability' | 'UI';
  readonly title: string;
  readonly detail: string;
}

export interface ReleaseEntry {
  readonly version: string;
  readonly date: string;
  readonly headline: string;
  readonly highlights: readonly ReleaseHighlight[];
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const LAST_SEEN_VERSION_KEY = 'eqwin.lastSeenVersion';
const LAST_PROMPTED_UPDATE_KEY = 'eqwin.lastPromptedUpdateVersion';

export const RELEASE_CATALOG: readonly ReleaseEntry[] = [
  {
    version: '0.2.1',
    date: '2026-12-28',
    headline: 'Crash-Proof Hi-Res Audio Engine & Update Center',
    highlights: [
      {
        category: 'Audio',
        title: 'Soporte nativo para DACs Hi-Res 24-bit y 32-bit PCM (hasta 384 kHz)',
        detail:
          'Decodificación/codificación nativa Float32, PCM16, PCM24 empaquetado y PCM32 sin desbordamientos de búfer.',
      },
      {
        category: 'Audio',
        title: 'Master Limiter C¹ libre de clicks/pops + riel acústico',
        detail:
          'Rodilla continua C¹ sin saltos en transientes y protección contra picos corruptos de driver que congelaban el volumen.',
      },
      {
        category: 'Stability',
        title: 'Auto-recuperación ante fallos y restauración garantizada de bocinas',
        detail:
          'Supervisor catch_unwind en tiempo real, panic hook global que devuelve el audio a tus bocinas físicas y hot-plug Bluetooth/USB con debounce.',
      },
      {
        category: 'UI',
        title: 'Ventana de Novedades, ícono dorado de estudio y recuperación de UI',
        detail:
          'Pop-up automático de novedades/actualizaciones, ícono Warm Studio Graphite & Brass unificado y StudioErrorBoundary que mantiene la música viva.',
      },
    ],
  },
];

/**
 * Pure OOP service managing release notes lookup, first-run "What's New" tracking,
 * and remote GitHub update note parsing.
 */
export class ReleaseNotesService {
  private readonly storage: StorageLike | null;

  constructor(storage?: StorageLike | null) {
    if (storage !== undefined) {
      this.storage = storage;
    } else if (typeof window !== 'undefined' && window.localStorage) {
      this.storage = window.localStorage;
    } else {
      this.storage = null;
    }
  }

  getEntryForVersion(version: string): ReleaseEntry {
    return (
      RELEASE_CATALOG.find((entry) => entry.version === version) ?? RELEASE_CATALOG[0]
    );
  }

  shouldShowWhatsNew(currentVersion: string): boolean {
    if (!this.storage) return false;
    try {
      return this.storage.getItem(LAST_SEEN_VERSION_KEY) !== currentVersion;
    } catch {
      return false;
    }
  }

  markVersionSeen(currentVersion: string): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(LAST_SEEN_VERSION_KEY, currentVersion);
    } catch {
      // Ignore storage quota / privacy mode failures cleanly
    }
  }

  shouldPromptRemoteUpdate(remoteVersion: string): boolean {
    if (!remoteVersion.trim()) return false;
    if (!this.storage) return true;
    try {
      return this.storage.getItem(LAST_PROMPTED_UPDATE_KEY) !== remoteVersion;
    } catch {
      return true;
    }
  }

  markRemoteUpdatePrompted(remoteVersion: string): void {
    if (!this.storage || !remoteVersion.trim()) return;
    try {
      this.storage.setItem(LAST_PROMPTED_UPDATE_KEY, remoteVersion);
    } catch {
      // Ignore storage errors cleanly
    }
  }

  parseRemoteNotes(rawNotes?: string): readonly string[] {
    if (!rawNotes) return [];
    return rawNotes
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*[-*•]\s*/, '').trim())
      .filter((line) => line.length > 0 && !line.startsWith('#'));
  }
}
