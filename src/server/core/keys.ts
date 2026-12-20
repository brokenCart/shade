// Redis key builders (spec §5). N = day number, S = season "YYYY-MM", uid = Reddit user ID.

export const K = {
  dayCurrent: 'day:current',
  rollover: (n: number) => `rollover:${n}`,
  day: (n: number) => `day:${n}`,
  /** postId → day N (lets any post find its day, live or archive). */
  postDay: 'postDay',
  guesses: (n: number) => `guesses:${n}`,
  peeks: (n: number) => `peeks:${n}`,
  heat: (n: number) => `heat:${n}`,
  heatFinal: (n: number) => `heatFinal:${n}`,
  scores: (n: number) => `scores:${n}`,
  clues: (n: number) => `clues:${n}`,
  clueVotes: (n: number) => `clueVotes:${n}`,
  clueSeq: 'clueSeq',
  userClue: (n: number) => `userClue:${n}`,
  userVotes: (n: number) => `userVotes:${n}`,
  shares: (n: number) => `shares:${n}`,
  user: (uid: string) => `user:${uid}`,
  /** uid → last seen username, for leaderboards. */
  names: 'names',
  palette: (uid: string, season: string) => `palette:${uid}:${season}`,
  lbSeason: (season: string) => `lb:season:${season}`,
  lbCluesmith: (season: string) => `lb:cluesmith:${season}`,
  recentTargets: 'recentTargets',
  seed: (n: number) => `seed:${n}`,
  /** Comma-separated day numbers that have a seed, in order. Later days cycle through them. */
  seedDays: 'seed:days',
  funnel: (n: number) => `funnel:${n}`,
  rate: (uid: string, bucket: number) => `rate:${uid}:${bucket}`,
} as const;

/** Every key that belongs to one Shade, for deleting it. The seed isn't included. */
export const dayKeys = (day: number): string[] => [
  K.day(day),
  K.rollover(day),
  K.guesses(day),
  K.peeks(day),
  K.heat(day),
  K.heatFinal(day),
  K.scores(day),
  K.clues(day),
  K.clueVotes(day),
  K.userClue(day),
  K.userVotes(day),
  K.shares(day),
  K.funnel(day),
];
