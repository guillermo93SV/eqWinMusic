import type { IAudioGateway } from './IAudioGateway';
import { MockAudioGateway } from './MockAudioGateway';
import { TauriAudioGateway } from './TauriAudioGateway';

/**
 * Factory selecting the live Tauri 2 IPC gateway when running inside
 * the native desktop shell, or MockAudioGateway in browser/test runtimes.
 */
export class AudioGatewayFactory {
  static isTauriRuntime(): boolean {
    return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  }

  static create(): IAudioGateway {
    if (AudioGatewayFactory.isTauriRuntime()) {
      return new TauriAudioGateway();
    }
    return new MockAudioGateway();
  }
}
