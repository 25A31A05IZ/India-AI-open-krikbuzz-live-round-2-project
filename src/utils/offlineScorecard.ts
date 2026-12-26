import type { ScoreboardDTO } from '../shared/matchTypes.ts';

export const OFFLINE_SCORECARD_KEY = 'krikbuzz_offline_scorecard_v1';

export interface OfflineScorecardSnapshot {
  matches: ScoreboardDTO[];
  syncedAt: string; // ISO string of last successful live sync
}

export function saveOfflineScorecard(matches: ScoreboardDTO[], syncedAt: Date = new Date()): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const payload: OfflineScorecardSnapshot = {
      matches,
      syncedAt: syncedAt.toISOString(),
    };
    window.localStorage.setItem(OFFLINE_SCORECARD_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private browsing errors gracefully.
  }
}

export function loadOfflineScorecard(): OfflineScorecardSnapshot | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(OFFLINE_SCORECARD_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OfflineScorecardSnapshot>;
    if (!Array.isArray(parsed.matches) || typeof parsed.syncedAt !== 'string') {
      return null;
    }
    return {
      matches: parsed.matches,
      syncedAt: parsed.syncedAt,
    };
  } catch {
    return null;
  }
}
