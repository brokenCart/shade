import type { RedisClient } from '@devvit/web/server';

/** The subset of Devvit's Redis client Shade uses (lets tests pass an in-memory fake). */
export type RedisLike = Pick<
  RedisClient,
  | 'get'
  | 'set'
  | 'del'
  | 'incrBy'
  | 'expire'
  | 'hGet'
  | 'hSet'
  | 'hSetNX'
  | 'hGetAll'
  | 'hMGet'
  | 'hIncrBy'
  | 'hDel'
  | 'hLen'
  | 'zAdd'
  | 'zIncrBy'
  | 'zRange'
  | 'zScore'
  | 'zRank'
  | 'zCard'
  | 'zRem'
>;

export type Deps = {
  redis: RedisLike;
  now: () => Date;
  /** How many clue colors a new day gets from yesterday's player count (tests pin this). */
  clueGroupsFor?: (yesterdayPlayers: number) => number;
};

/** Reddit side effects needed by the rollover, injected so the rollover is testable. */
/** Sets or clears a player's user flair in the current subreddit (as the app). */
export type FlairOps = {
  set: (username: string, text: string) => Promise<void>;
  remove: (username: string) => Promise<void>;
};

export type RedditOps = {
  createDayPost: (input: { day: number; clue: string; dateISO: string }) => Promise<{ postId: string }>;
  createPinnedComment: (input: { postId: string; day: number }) => Promise<{ commentId: string }>;
};

export type DayRecord = {
  postId?: string;
  dateISO?: string;
  /** The latest date before this Shade's that had a Shade ('' for the first); streaks count these dates. */
  prevDate?: string;
  guessR?: string;
  guessC?: string;
  clue1?: string;
  clue1Author?: string;
  clue1AuthorUid?: string;
  clue1Id?: string;
  clue2?: string;
  clue2Author?: string;
  clue2AuthorUid?: string;
  clue2Id?: string;
  /** Older days: their single clue color. */
  clueR?: string;
  clueC?: string;
  /** Today's clue colors, one per group: "r,c;r,c;…". */
  clueCells?: string;
  /** Which of yesterday's clue groups this day's answer came from ('' when it didn't come from a clue round). */
  fromGroup?: string;
  pinnedCommentId?: string;
  finalized?: string;
  ready?: string;
};

/** `unranked`: the player was shown this answer in yesterday's clue round, so the guess stays off the boards. */
export type StoredGuess = { r: number; c: number; score: number; peek: boolean; ts: number; unranked?: boolean };

export type StoredClue = {
  text: string;
  authorUid: string;
  authorName: string;
  ts: number;
  fromTeam?: boolean;
  /** Which of the day's clue colors this clue describes (0 when missing). */
  group?: number;
};

export type UserRecord = {
  streak: number;
  bestStreak: number;
  /** UTC date ("YYYY-MM-DD") of the last Shade played live; '' before the first. */
  lastPlayedDate: string;
  played: number;
  totalScore: number;
  bullseyes: number;
};
