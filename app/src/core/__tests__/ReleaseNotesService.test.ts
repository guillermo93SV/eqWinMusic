import { describe, expect, it } from 'vitest';
import { ReleaseNotesService, type StorageLike } from '../services/ReleaseNotesService';

class MemoryStorage implements StorageLike {
  private readonly store = new Map<string, string>();
  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
}

describe('ReleaseNotesService', () => {
  it('shows What is New once per version and suppresses after marking seen', () => {
    const svc = new ReleaseNotesService(new MemoryStorage());
    expect(svc.shouldShowWhatsNew('0.2.1')).toBe(true);

    svc.markVersionSeen('0.2.1');
    expect(svc.shouldShowWhatsNew('0.2.1')).toBe(false);
    expect(svc.shouldShowWhatsNew('0.2.2')).toBe(true);
  });

  it('tracks remote update pop-up prompt per target version', () => {
    const svc = new ReleaseNotesService(new MemoryStorage());
    expect(svc.shouldPromptRemoteUpdate('0.2.2')).toBe(true);
    svc.markRemoteUpdatePrompted('0.2.2');
    expect(svc.shouldPromptRemoteUpdate('0.2.2')).toBe(false);
    expect(svc.shouldPromptRemoteUpdate('0.3.0')).toBe(true);
  });

  it('parses bulleted remote release notes cleanly and ignores headers', () => {
    const svc = new ReleaseNotesService(null);
    const items = svc.parseRemoteNotes(
      '## eqWinMusic v0.2.1\n- Native 24/32-bit PCM DAC codecs\n* C1 click-free Master Limiter\n\n  • Global panic speaker recovery',
    );
    expect(items).toEqual([
      'Native 24/32-bit PCM DAC codecs',
      'C1 click-free Master Limiter',
      'Global panic speaker recovery',
    ]);
  });
});
