import type { BallEventDTO, ScoreboardDTO } from './matchTypes.ts';

export type MatchNotificationKind =
  | 'wicket'
  | 'over_complete'
  | 'six'
  | 'innings_change';

export interface MatchNotification {
  id: string; // Deterministic dedupe key: `${matchId}:${seq}:${kind}`
  matchId: string;
  seq: number;
  kind: MatchNotificationKind;
  title: string;
  body: string;
  createdAt: string;
  read: boolean;
}

export interface NotificationPreferences {
  wickets: boolean;
  overComplete: boolean;
  importantEvents: boolean;
  browserAlerts: boolean;
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  wickets: true,
  overComplete: true,
  importantEvents: true,
  browserAlerts: false,
};

export function shouldDeliverNotification(
  kind: MatchNotificationKind,
  prefs: NotificationPreferences,
): boolean {
  if (kind === 'wicket') return prefs.wickets;
  if (kind === 'over_complete') return prefs.overComplete;
  return prefs.importantEvents;
}

/**
 * Derives deterministic notifications strictly from real persisted ball events
 * and scoreboard snapshots. Never fabricates events.
 */
export function deriveNotificationsFromBall(params: {
  ball: BallEventDTO;
  scoreboard?: ScoreboardDTO | null;
  previousInningsNumber?: number | null;
}): MatchNotification[] {
  const { ball, scoreboard, previousInningsNumber } = params;
  const createdAt = ball.createdAt || new Date().toISOString();
  const events: MatchNotification[] = [];

  if (ball.isWicket) {
    const scoreSuffix = scoreboard ? ` · ${scoreboard.battingTeam} ${scoreboard.scoreLabel}` : '';
    const dismissal = ball.wicketType ? ball.wicketType.replace(/_/g, ' ').toLowerCase() : 'out';
    events.push({
      id: `${ball.matchId}:${ball.seq}:wicket`,
      matchId: ball.matchId,
      seq: ball.seq,
      kind: 'wicket',
      title: `WICKET! ${ball.batsman} (${dismissal})`,
      body: `${ball.overLabel} · Bowled by ${ball.bowler}${scoreSuffix}`,
      createdAt,
      read: false,
    });
  } else if (ball.runs === 6) {
    const scoreSuffix = scoreboard ? ` · ${scoreboard.scoreLabel}` : '';
    events.push({
      id: `${ball.matchId}:${ball.seq}:six`,
      matchId: ball.matchId,
      seq: ball.seq,
      kind: 'six',
      title: `SIX by ${ball.batsman}!`,
      body: `${ball.overLabel} · Off ${ball.bowler}${scoreSuffix}`,
      createdAt,
      read: false,
    });
  }

  if (ball.isLegal && ball.ballNumber === 6) {
    const completedOverNumber = ball.overNumber + 1;
    const scoreText = scoreboard
      ? `${scoreboard.battingTeam} ${scoreboard.scoreLabel} (${scoreboard.overs} ov)`
      : `Innings ${ball.inningsNumber}`;
    events.push({
      id: `${ball.matchId}:${ball.seq}:over_complete`,
      matchId: ball.matchId,
      seq: ball.seq,
      kind: 'over_complete',
      title: `Over ${completedOverNumber} Complete`,
      body: `${scoreText} · Predictions settled for Over ${completedOverNumber}.`,
      createdAt,
      read: false,
    });
  }

  if (
    typeof previousInningsNumber === 'number' &&
    previousInningsNumber > 0 &&
    ball.inningsNumber > previousInningsNumber
  ) {
    events.push({
      id: `${ball.matchId}:${ball.seq}:innings_change`,
      matchId: ball.matchId,
      seq: ball.seq,
      kind: 'innings_change',
      title: `Innings ${ball.inningsNumber} Underway`,
      body: scoreboard
        ? `${scoreboard.battingTeam} batting vs ${scoreboard.bowlingTeam}${
            scoreboard.targetRuns ? ` · Target ${scoreboard.targetRuns}` : ''
          }`
        : `Transitioned from Innings ${previousInningsNumber} to Innings ${ball.inningsNumber}.`,
      createdAt,
      read: false,
    });
  }

  return events;
}
