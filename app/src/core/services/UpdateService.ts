import { AudioGatewayFactory } from '../gateways/AudioGatewayFactory';

export const APP_VERSION = '0.2.0';

export interface UpdateProgressEvent {
  readonly downloadedBytes: number;
  readonly totalBytes: number | null;
  readonly percent: number | null;
}

export interface UpdateCheckResult {
  readonly available: boolean;
  readonly currentVersion: string;
  readonly version?: string;
  readonly notes?: string;
  readonly error?: string;
  readonly install?: (onProgress?: (progress: UpdateProgressEvent) => void) => Promise<void>;
}

/**
 * Clean OOP wrapper around `@tauri-apps/plugin-updater` and `@tauri-apps/plugin-process`.
 * Safely no-ops in non-Tauri browser preview and handles offline/network failures silently.
 */
export class UpdateService {
  readonly currentVersion: string;

  constructor(currentVersion = APP_VERSION) {
    this.currentVersion = currentVersion;
  }

  async checkForUpdate(): Promise<UpdateCheckResult> {
    if (!AudioGatewayFactory.isTauriRuntime()) {
      return {
        available: false,
        currentVersion: this.currentVersion,
      };
    }

    try {
      const [{ check }, { relaunch }] = await Promise.all([
        import('@tauri-apps/plugin-updater'),
        import('@tauri-apps/plugin-process'),
      ]);

      const update = await check();
      if (!update) {
        return {
          available: false,
          currentVersion: this.currentVersion,
        };
      }

      return {
        available: true,
        currentVersion: this.currentVersion,
        version: update.version,
        notes: update.body ?? undefined,
        install: async (onProgress) => {
          let totalBytes: number | null = null;
          let downloadedBytes = 0;

          await update.downloadAndInstall((event) => {
            if (event.event === 'Started') {
              totalBytes = event.data.contentLength ?? null;
              downloadedBytes = 0;
              onProgress?.({ downloadedBytes, totalBytes, percent: 0 });
            } else if (event.event === 'Progress') {
              downloadedBytes += event.data.chunkLength;
              const percent =
                totalBytes && totalBytes > 0
                  ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100))
                  : null;
              onProgress?.({ downloadedBytes, totalBytes, percent });
            } else if (event.event === 'Finished') {
              onProgress?.({ downloadedBytes, totalBytes, percent: 100 });
            }
          });

          await relaunch();
        },
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to reach update server.';
      return {
        available: false,
        currentVersion: this.currentVersion,
        error: message,
      };
    }
  }
}
