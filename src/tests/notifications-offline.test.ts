import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  deriveNotificationsFromBall,
  shouldDeliverNotification,
} from '../shared/notificationTypes.ts';
import type { BallEventDTO, ScoreboardDTO } from '../shared/matchTypes.ts';
import {
  isSpeechRecognitionSupported,
  mapSpeechErrorMessage,
} from '../hooks/useSpeechAssistant.ts';
import { loadOfflineScorecard, saveOfflineScorecard } from '../utils/offlineScorecard.ts';

function makeBall(overrides: Partial<BallEventDTO> = {}): BallEventDTO {
  return {
    id: 'b-1',
    matchId: 'demo',
    inningsId: 'inn-1',
    inningsNumber: 1,
    seq: 10,
    overNumber: 1,
    ballNumber: 4,
    overLabel: '1.4',
    batsman: 'Virat Kohli',
    bowler: 'Mitchell Starc',
    runs: 0,
    extras: 0,
    extraType: null,
    isWicket: false,
    wicketType: null,
    isLegal: true,
    totalRunsOnBall: 0,
    commentary: 'Test ball',
    badgeLabel: '0',
    createdAt: '2026-12-26T12:00:00.000Z',
    ...overrides,
  };
}

const sampleScoreboard = {
  matchId: 'demo',
  battingTeam: 'India',
  bowlingTeam: 'Australia',
  scoreLabel: '45/2',
  overs: '2.0',
} as ScoreboardDTO;

describe('Match Notifications, PWA Assets, Offline Cache & Voice Fallback', () => {
  it('1. derives deterministic wicket, six, over-completion, and innings-change notifications without fabrication', () => {
    const wicket = deriveNotificationsFromBall({
      ball: makeBall({ seq: 11, isWicket: true, wicketType: 'BOWLED' }),
      scoreboard: sampleScoreboard,
    });
    expect(wicket).toHaveLength(1);
    expect(wicket[0]?.id).toBe('demo:11:wicket');
    expect(wicket[0]?.kind).toBe('wicket');
    expect(wicket[0]?.title).toContain('WICKET');

    const overEndSix = deriveNotificationsFromBall({
      ball: makeBall({ seq: 12, ballNumber: 6, isLegal: true, runs: 6 }),
      scoreboard: sampleScoreboard,
    });
    expect(overEndSix.map((n) => n.kind)).toEqual(['six', 'over_complete']);
    expect(overEndSix[1]?.id).toBe('demo:12:over_complete');

    const inningsShift = deriveNotificationsFromBall({
      ball: makeBall({ seq: 13, inningsNumber: 2, overNumber: 0, ballNumber: 1 }),
      scoreboard: sampleScoreboard,
      previousInningsNumber: 1,
    });
    expect(inningsShift.map((n) => n.kind)).toEqual(['innings_change']);

    const dot = deriveNotificationsFromBall({
      ball: makeBall({ seq: 14, runs: 0, isWicket: false, ballNumber: 2 }),
      scoreboard: sampleScoreboard,
    });
    expect(dot).toHaveLength(0);
  });

  it('2. respects notification preferences strictly', () => {
    const prefs = {
      ...DEFAULT_NOTIFICATION_PREFERENCES,
      wickets: false,
      overComplete: true,
      importantEvents: false,
    };
    expect(shouldDeliverNotification('wicket', prefs)).toBe(false);
    expect(shouldDeliverNotification('over_complete', prefs)).toBe(true);
    expect(shouldDeliverNotification('six', prefs)).toBe(false);
    expect(shouldDeliverNotification('innings_change', prefs)).toBe(false);
  });

  it('3. verifies required PWA icons exist in /public for Chromium and iOS Safari installability', () => {
    const publicDir = path.resolve(process.cwd(), 'public');
    for (const file of [
      'icon.svg',
      'pwa-192x192.png',
      'pwa-512x512.png',
      'pwa-maskable-512x512.png',
      'apple-touch-icon.png',
    ]) {
      const fullPath = path.join(publicDir, file);
      expect(fs.existsSync(fullPath)).toBe(true);
      expect(fs.statSync(fullPath).size).toBeGreaterThan(200);
    }
  });

  it('4. maps voice permission/device errors clearly and handles unsupported Node/browser environments safely', () => {
    expect(isSpeechRecognitionSupported()).toBe(false);
    expect(mapSpeechErrorMessage('not-allowed')).toContain('permission denied');
    expect(mapSpeechErrorMessage('audio-capture')).toContain('No microphone');
    expect(mapSpeechErrorMessage('no-speech')).toContain('No speech detected');
  });

  it('5. offline scorecard helper degrades gracefully outside browser and never throws', () => {
    expect(() => saveOfflineScorecard([sampleScoreboard])).not.toThrow();
    expect(loadOfflineScorecard()).toBeNull();
  });
});
