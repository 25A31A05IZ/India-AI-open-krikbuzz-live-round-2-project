import {
  boolean,
  index,
  integer,
  pgEnum,
  pgTable,
  real,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';

export const userRoleEnum = pgEnum('user_role', ['FAN', 'ADMIN']);

export const users = pgTable('app_users', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: userRoleEnum('role').notNull().default('FAN'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Phase 3 Live Cricket Engine models
export const liveMatches = pgTable('live_matches', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  status: text('status').notNull().default('LIVE'),
  currentInnings: integer('current_innings').notNull().default(1),
  battingTeam: text('batting_team').notNull(),
  bowlingTeam: text('bowling_team').notNull(),
  totalRuns: integer('total_runs').notNull().default(0),
  totalWickets: integer('total_wickets').notNull().default(0),
  totalLegalBalls: integer('total_legal_balls').notNull().default(0),
  totalOversLimit: integer('total_overs_limit').notNull().default(20),
  striker: text('striker').notNull(),
  nonStriker: text('non_striker').notNull(),
  currentBowler: text('current_bowler').notNull(),
  lastSeq: integer('last_seq').notNull().default(0),
  cycleNumber: integer('cycle_number').notNull().default(1),
  targetRuns: integer('target_runs'),
  simulatorPaused: boolean('simulator_paused').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const innings = pgTable(
  'innings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    matchId: text('match_id')
      .references(() => liveMatches.id, { onDelete: 'cascade' })
      .notNull(),
    inningsNumber: integer('innings_number').notNull(),
    battingTeam: text('batting_team').notNull(),
    bowlingTeam: text('bowling_team').notNull(),
    totalRuns: integer('total_runs').notNull().default(0),
    totalWickets: integer('total_wickets').notNull().default(0),
    legalBalls: integer('legal_balls').notNull().default(0),
    extras: integer('extras').notNull().default(0),
    targetRuns: integer('target_runs'),
    status: text('status').notNull().default('IN_PROGRESS'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('innings_match_number_idx').on(table.matchId, table.inningsNumber),
  ],
);

export const liveBalls = pgTable(
  'live_balls',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    matchId: text('match_id')
      .references(() => liveMatches.id, { onDelete: 'cascade' })
      .notNull(),
    inningsId: uuid('innings_id')
      .references(() => innings.id, { onDelete: 'cascade' })
      .notNull(),
    inningsNumber: integer('innings_number').notNull(),
    seq: integer('seq').notNull(),
    overNumber: integer('over_number').notNull(),
    ballNumber: integer('ball_number').notNull(),
    batsman: text('batsman').notNull(),
    bowler: text('bowler').notNull(),
    runs: integer('runs').notNull().default(0),
    extras: integer('extras').notNull().default(0),
    extraType: text('extra_type'),
    isWicket: boolean('is_wicket').notNull().default(false),
    wicketType: text('wicket_type'),
    isLegal: boolean('is_legal').notNull().default(true),
    totalRunsOnBall: integer('total_runs_on_ball').notNull().default(0),
    commentary: text('commentary').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('live_balls_match_seq_idx').on(table.matchId, table.seq),
    index('live_balls_match_innings_seq_idx').on(table.matchId, table.inningsId, table.seq),
  ],
);

export const players = pgTable(
  'players',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    team: text('team').notNull(),
    role: text('role').notNull(),
    battingOrder: integer('batting_order').notNull().default(1),
  },
  (table) => [uniqueIndex('players_name_team_idx').on(table.name, table.team)],
);

export const battingStats = pgTable(
  'batting_stats',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    matchId: text('match_id')
      .references(() => liveMatches.id, { onDelete: 'cascade' })
      .notNull(),
    inningsId: uuid('innings_id')
      .references(() => innings.id, { onDelete: 'cascade' })
      .notNull(),
    playerId: uuid('player_id')
      .references(() => players.id, { onDelete: 'cascade' })
      .notNull(),
    playerName: text('player_name').notNull(),
    runs: integer('runs').notNull().default(0),
    ballsFaced: integer('balls_faced').notNull().default(0),
    fours: integer('fours').notNull().default(0),
    sixes: integer('sixes').notNull().default(0),
    isOut: boolean('is_out').notNull().default(false),
    dismissalText: text('dismissal_text'),
    strikeRate: real('strike_rate').notNull().default(0),
  },
  (table) => [uniqueIndex('batting_stats_innings_player_idx').on(table.inningsId, table.playerId)],
);

export const bowlingStats = pgTable(
  'bowling_stats',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    matchId: text('match_id')
      .references(() => liveMatches.id, { onDelete: 'cascade' })
      .notNull(),
    inningsId: uuid('innings_id')
      .references(() => innings.id, { onDelete: 'cascade' })
      .notNull(),
    playerId: uuid('player_id')
      .references(() => players.id, { onDelete: 'cascade' })
      .notNull(),
    playerName: text('player_name').notNull(),
    legalBalls: integer('legal_balls').notNull().default(0),
    overs: text('overs').notNull().default('0.0'),
    runsConceded: integer('runs_conceded').notNull().default(0),
    wickets: integer('wickets').notNull().default(0),
    economy: real('economy').notNull().default(0),
  },
  (table) => [uniqueIndex('bowling_stats_innings_player_idx').on(table.inningsId, table.playerId)],
);

export const livePredictions = pgTable(
  'live_predictions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    matchId: text('match_id')
      .references(() => liveMatches.id, { onDelete: 'cascade' })
      .notNull(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    innings: integer('innings').notNull(),
    over: integer('over').notNull(),
    bucket: text('bucket').notNull(),
    actualRuns: integer('actual_runs'),
    actualBucket: text('actual_bucket'),
    isCorrect: boolean('is_correct'),
    pointsAwarded: integer('points_awarded'),
    settled: boolean('settled').notNull().default(false),
    settledAt: timestamp('settled_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('live_predictions_match_user_innings_over_idx').on(
      table.matchId,
      table.userId,
      table.innings,
      table.over,
    ),
    index('live_predictions_match_innings_over_settled_idx').on(
      table.matchId,
      table.innings,
      table.over,
      table.settled,
    ),
  ],
);

export const liveChatMessages = pgTable(
  'live_chat_messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    matchId: text('match_id')
      .references(() => liveMatches.id, { onDelete: 'cascade' })
      .notNull(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    userName: text('user_name').notNull(),
    text: text('text').notNull(),
    moderationStatus: text('moderation_status').notNull().default('APPROVED'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('live_chat_messages_match_created_idx').on(table.matchId, table.createdAt),
  ],
);

// Retained empty Milestone 1 placeholder tables to allow non-interactive Drizzle push.
export const matches = pgTable('matches', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  teamA: text('team_a').notNull(),
  teamB: text('team_b').notNull(),
  venue: text('venue').notNull(),
  format: text('format').notNull().default('T20'),
  status: text('status').notNull().default('scheduled'),
  totalOvers: integer('total_overs').notNull().default(20),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const balls = pgTable(
  'balls',
  {
    id: serial('id').primaryKey(),
    matchId: integer('match_id')
      .references(() => matches.id, { onDelete: 'cascade' })
      .notNull(),
    seq: integer('seq').notNull(),
    innings: integer('innings').notNull(),
    over: integer('over').notNull(),
    ballInOver: integer('ball_in_over').notNull(),
    batter: text('batter').notNull(),
    bowler: text('bowler').notNull(),
    runsBatter: integer('runs_batter').notNull().default(0),
    runsExtras: integer('runs_extras').notNull().default(0),
    extraType: text('extra_type'),
    isWicket: boolean('is_wicket').notNull().default(false),
    wicketType: text('wicket_type'),
    commentary: text('commentary').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('balls_match_seq_idx').on(table.matchId, table.seq)],
);

export const predictions = pgTable(
  'match_predictions',
  {
    id: serial('id').primaryKey(),
    matchId: integer('match_id')
      .references(() => matches.id, { onDelete: 'cascade' })
      .notNull(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    innings: integer('innings').notNull(),
    over: integer('over').notNull(),
    bucket: text('bucket').notNull(),
    actualRuns: integer('actual_runs'),
    pointsAwarded: integer('points_awarded'),
    settled: boolean('settled').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('match_predictions_match_user_innings_over_idx').on(
      table.matchId,
      table.userId,
      table.innings,
      table.over,
    ),
  ],
);

export const chatMessages = pgTable('match_chat_messages', {
  id: serial('id').primaryKey(),
  matchId: integer('match_id')
    .references(() => matches.id, { onDelete: 'cascade' })
    .notNull(),
  userId: uuid('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  text: text('text').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const legacyUsers = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  role: text('role').notNull().default('USER'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const legacyPredictions = pgTable(
  'predictions',
  {
    id: serial('id').primaryKey(),
    matchId: integer('match_id')
      .references(() => matches.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => legacyUsers.id, { onDelete: 'cascade' })
      .notNull(),
    innings: integer('innings').notNull(),
    over: integer('over').notNull(),
    bucket: text('bucket').notNull(),
    actualRuns: integer('actual_runs'),
    pointsAwarded: integer('points_awarded'),
    settled: boolean('settled').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('predictions_match_user_innings_over_idx').on(
      table.matchId,
      table.userId,
      table.innings,
      table.over,
    ),
  ],
);

export const legacyChatMessages = pgTable('chat_messages', {
  id: serial('id').primaryKey(),
  matchId: integer('match_id')
    .references(() => matches.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id')
    .references(() => legacyUsers.id, { onDelete: 'cascade' })
    .notNull(),
  text: text('text').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const liveMatchesRelations = relations(liveMatches, ({ many }) => ({
  innings: many(innings),
  balls: many(liveBalls),
  battingStats: many(battingStats),
  bowlingStats: many(bowlingStats),
}));

export const inningsRelations = relations(innings, ({ one, many }) => ({
  match: one(liveMatches, {
    fields: [innings.matchId],
    references: [liveMatches.id],
  }),
  balls: many(liveBalls),
  battingStats: many(battingStats),
  bowlingStats: many(bowlingStats),
}));

export const liveBallsRelations = relations(liveBalls, ({ one }) => ({
  match: one(liveMatches, {
    fields: [liveBalls.matchId],
    references: [liveMatches.id],
  }),
  innings: one(innings, {
    fields: [liveBalls.inningsId],
    references: [innings.id],
  }),
}));

export const playersRelations = relations(players, ({ many }) => ({
  battingStats: many(battingStats),
  bowlingStats: many(bowlingStats),
}));

export type UserRole = (typeof userRoleEnum.enumValues)[number];
export type UserRecord = typeof users.$inferSelect;
export type PublicUser = Omit<UserRecord, 'passwordHash'>;
export type LiveMatchRecord = typeof liveMatches.$inferSelect;
export type InningsRecord = typeof innings.$inferSelect;
export type LiveBallRecord = typeof liveBalls.$inferSelect;
export type PlayerRecord = typeof players.$inferSelect;
export type BattingStatsRecord = typeof battingStats.$inferSelect;
export type BowlingStatsRecord = typeof bowlingStats.$inferSelect;
