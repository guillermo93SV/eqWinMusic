import type { AutoEqProfileEntry, PresetDto } from '../models/AudioTypes';
import { BUILT_IN_AUTOEQ_PROFILES } from './AutoEqCatalogData';

interface ScoredEntry {
  readonly entry: AutoEqProfileEntry;
  readonly score: number;
}

/**
 * Reusable AutoEQ headphone catalog service with tokenized fuzzy search
 * and conversion to parametric PresetDto payloads.
 */
export class AutoEqCatalogService {
  private readonly entries: readonly AutoEqProfileEntry[];

  constructor(entries: readonly AutoEqProfileEntry[] = BUILT_IN_AUTOEQ_PROFILES) {
    this.entries = entries;
  }

  getAll(): readonly AutoEqProfileEntry[] {
    return this.entries;
  }

  getById(id: string): AutoEqProfileEntry | undefined {
    return this.entries.find((entry) => entry.id === id);
  }

  search(query: string, limit = 12): AutoEqProfileEntry[] {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) {
      return this.entries.slice(0, limit);
    }

    const tokens = trimmed.split(/\s+/).filter(Boolean);
    const scored: ScoredEntry[] = [];

    for (const entry of this.entries) {
      const score = this.computeRelevanceScore(entry, trimmed, tokens);
      if (score > 0) {
        scored.push({ entry, score });
      }
    }

    scored.sort((a, b) => b.score - a.score || a.entry.model.localeCompare(b.entry.model));
    return scored.slice(0, limit).map((item) => item.entry);
  }

  toPresetDto(entry: AutoEqProfileEntry, deviceId: string | null = null): PresetDto {
    return {
      id: entry.id,
      name: `${entry.manufacturer} ${entry.model}`,
      category: 'autoeq',
      mode: 'expert',
      preampDb: entry.preampDb,
      bands: entry.bands.map((band) => ({ ...band })),
      deviceId,
    };
  }

  private computeRelevanceScore(
    entry: AutoEqProfileEntry,
    fullQuery: string,
    tokens: readonly string[],
  ): number {
    const fullName = `${entry.manufacturer} ${entry.model}`.toLowerCase();
    const modelLower = entry.model.toLowerCase();
    const brandLower = entry.manufacturer.toLowerCase();

    if (fullName === fullQuery || modelLower === fullQuery) {
      return 1000;
    }

    let score = 0;
    if (fullName.startsWith(fullQuery) || modelLower.startsWith(fullQuery)) {
      score += 300;
    } else if (fullName.includes(fullQuery)) {
      score += 180;
    }

    let matchedTokens = 0;
    for (const token of tokens) {
      if (modelLower.includes(token)) {
        score += 90;
        matchedTokens++;
      } else if (brandLower.includes(token)) {
        score += 70;
        matchedTokens++;
      } else if (this.isSubsequence(token, fullName)) {
        score += 35;
        matchedTokens++;
      }
    }

    // Require every query token to match (substring or fuzzy subsequence)
    return matchedTokens === tokens.length ? score : 0;
  }

  private isSubsequence(needle: string, haystack: string): boolean {
    let i = 0;
    for (let j = 0; j < haystack.length && i < needle.length; j++) {
      if (needle[i] === haystack[j]) {
        i++;
      }
    }
    return i === needle.length;
  }
}
