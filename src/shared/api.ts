// Request/response shapes shared by client and server.

export type CellRef = { r: number; c: number };

/** `coAuthors`: how many other players wrote the same clue (merged into this one). */
export type ClueInfo = { text: string; author: string; fromTeam: boolean; coAuthors?: number };

export type Heatmap = {
  /** "r,c" → count of real guesses. */
  cells: Record<string, number>;
  total: number;
  /** Labeled "Shade team test guesses" shown only while real guesses < 5. */
  testLayer: string[] | null;
};

export type GuessResult = {
  r: number;
  c: number;
  score: number;
  peeked: boolean;
  bullseye: boolean;
  target: CellRef;
  /** True when the swatch was added to the season palette. */
  collected: boolean;
  archive: boolean;
  /** The player saw this color in yesterday's clue round, so the score stays off the leaderboard. */
  unranked: boolean;
  /** Percent of the day's other ranked players who scored lower; null when unranked or nobody else has played. */
  beat: number | null;
};

export type PaletteSwatch = { day: number; hex: string };

/** A Shade posted this season: its day number and the day of the month (UTC) it was posted. */
export type SeasonDay = { day: number; date: number };

export type MyProgress = {
  guess: GuessResult | null;
  peeked: boolean;
  clue: string | null;
  voted: boolean;
  shared: boolean;
};

export type UserStats = {
  streak: number;
  bestStreak: number;
  played: number;
  bullseyes: number;
  palette: PaletteSwatch[];
  /** Every Shade posted so far this season, oldest first. */
  seasonDays: SeasonDay[];
  season: string;
};

export type DayMode = 'live' | 'archive';

export type StateResponse = {
  type: 'state';
  day: number;
  currentDay: number;
  mode: DayMode;
  dateISO: string;
  clue1: ClueInfo;
  /** Only present after the player peeked or guessed. */
  clue2: ClueInfo | null;
  /** Whether a second clue exists (its text stays hidden until peek/guess). */
  hasClue2: boolean;
  playCount: number;
  /** This player's color for today's clue round (live days only, and only after the player guessed). */
  clueTarget: CellRef | null;
  /** How many clue colors today has. */
  clueColors: number;
  /** The player saw today's answer in yesterday's clue round (their guess won't be ranked). */
  unranked: boolean;
  /** Present after the player guessed (live): the guess-round heatmap. */
  heatmap: Heatmap | null;
  /** Archive: winning clues written for this day's clue target, and its final heatmap. */
  archiveWinners: ClueInfo[] | null;
  me: MyProgress;
  /** Archive: the player's own result from when this day was live (null if they didn't play it). */
  pastGuess: GuessResult | null;
  stats: UserStats;
  loggedIn: boolean;
  /** True from 23:58 UTC until the next rollover finishes. */
  rolloverSoon: boolean;
  /** Link to the latest live day when viewing an archive post. */
  latestPostUrl: string | null;
};

export type PeekResponse = { type: 'peek'; clue2: ClueInfo };

export type GuessResponse = {
  type: 'guess';
  result: GuessResult;
  heatmap: Heatmap | null;
  clue1: ClueInfo;
  clue2: ClueInfo | null;
  stats: UserStats;
  /** The color this player writes a clue for next (live days only). */
  clueTarget: CellRef | null;
};

export type ClueResponse = { type: 'clue'; text: string };

export type VoteChoice = { id: string; text: string; fromTeam: boolean };
export type CluesResponse = { type: 'clues'; choices: VoteChoice[]; closed: boolean };

export type VoteResponse = { type: 'vote'; votedIds: string[] };

export type ClueStats = {
  day: number;
  text: string;
  votes: number;
  rank: number;
  totalClues: number;
  /** Whether this clue's color was the one picked for the next day. */
  colorPicked: boolean;
  /** Set when the clue was picked as clue #1 or #2 for the next day. */
  played: { slot: 1 | 2; guesses: number; avgScore: number } | null;
};

/** `me` marks the viewer's own row. */
export type LeaderRow = { name: string; score: number; me?: boolean };

export type MeResponse = {
  type: 'me';
  stats: UserStats;
  seasonRank: number | null;
  cluesmithRank: number | null;
  yesterdayClue: ClueStats | null;
  seasonTop: LeaderRow[];
  cluesmithTop: LeaderRow[];
  /** The viewer's own rows, for showing below the top 5; null when they aren't on that board. */
  seasonMe: LeaderRow | null;
  cluesmithMe: LeaderRow | null;
  /** Today's guess scores (live day only). */
  todayTop: LeaderRow[];
  todayRank: number | null;
  todayMe: LeaderRow | null;
  /** Whether the player turned on their streak flair, and what it says now. */
  flair: { on: boolean; text: string } | null;
};

export type FlairResponse = { type: 'flair'; on: boolean; text: string };

export type ResultsResponse = {
  type: 'results';
  day: number;
  heatmap: Heatmap;
  target: CellRef | null;
  clue1: ClueInfo;
  clue2: ClueInfo | null;
  winners: ClueInfo[];
  top: LeaderRow[];
};

export type ShareResponse = { type: 'share'; text: string; asUser: boolean };

export type SplashResponse = {
  type: 'splash';
  day: number;
  clue: string;
  playCount: number;
  mode: DayMode;
  /** The viewer's result when they played this day (for an archive post, from when it was live). */
  mine: { score: number; streak: number } | null;
};

/** An earlier day's post. The color is only shown to players who guessed it, so it never spoils a practice round. */
export type PastShade = { day: number; clue: string; url: string; mine: { score: number; hex: string } | null };

export type HistoryResponse = { type: 'history'; days: PastShade[] };

export type ErrorResponse = { type: 'error'; code: string; message: string };
