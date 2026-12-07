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
};

/** Reddit side effects needed by the rollover, injected so the rollover is testable. */
export type RedditOps = {
  createDayPost: (input: { day: number; clue: string; dateISO: string }) => Promise<{ postId: string }>;
  createPinnedComment: (input: { postId: string; day: number }) => Promise<{ commentId: string }>;
};

export type DayRecord = {
  postId?: string;
  dateISO?: string;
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
  clueR?: string;
  clueC?: string;
  pinnedCommentId?: string;
  finalized?: string;
  ready?: string;
};

export type StoredGuess = { r: number; c: number; score: number; peek: boolean; ts: number };

export type StoredClue = {
  text: string;
  authorUid: string;
  authorName: string;
  ts: number;
  fromTeam?: boolean;
};

export type UserRecord = {
  streak: number;
  bestStreak: number;
  lastPlayedDay: number;
  played: number;
  totalScore: number;
  bullseyes: number;
};
