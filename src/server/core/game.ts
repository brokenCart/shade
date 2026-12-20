import type {
  CellRef,
  ClueInfo,
  ClueStats,
  CluesResponse,
  GuessResult,
  Heatmap,
  LeaderRow,
  MeResponse,
  MyProgress,
  PastShade,
  ResultsResponse,
  SplashResponse,
  StateResponse,
  UserStats,
  VoteChoice,
} from '../../shared/api';
import { cellAt, finalScore, isBullseye, isValidCell, PALETTE_THRESHOLD, parseCellKey, seededRandom } from '../../shared/grid';
import { MAX_VOTES, VOTE_CHOICES, validateClue } from '../../shared/rules';
import { shareMarkdown } from '../../shared/share';
import { K } from './keys';
import { getSeed } from './seed';
import { nearMidnightUTC, seasonOf, utcDateISO } from './time';
import type { DayRecord, Deps, RedisLike, StoredClue, StoredGuess } from './types';
import { currentStreak, getStats, recordPlay } from './users';

export class GameError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: 400 | 401 | 403 | 404 | 409 | 429 | 503 = 400
  ) {
    super(message);
  }
}

export type Ctx = {
  uid: string | null;
  username: string | null;
  postId: string | null;
};

export const SEED_MISSING_CLUE = 'Seed missing';
export const TEAM_NAME = 'the Shade team';
const TEST_LAYER_THRESHOLD = 5;
const RATE_LIMIT_PER_MINUTE = 30;

// ---------- small helpers ----------

export function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function seededShuffle<T>(items: readonly T[], seed: number): T[] {
  const rand = seededRandom(seed);
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j] as T, a[i] as T];
  }
  return a;
}

export function parseJSON<T>(raw: string | undefined | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function requireUser(ctx: Ctx): string {
  if (!ctx.uid) throw new GameError('login', 'Log in to Reddit to play.', 401);
  return ctx.uid;
}

export async function funnel(redis: RedisLike, day: number, step: string): Promise<void> {
  try {
    await redis.hIncrBy(K.funnel(day), step, 1);
  } catch (e) {
    console.warn('[funnel]', step, e);
  }
}

export async function rateLimit(deps: Deps, uid: string): Promise<void> {
  const bucket = Math.floor(deps.now().getTime() / 60_000);
  const key = K.rate(uid, bucket);
  const n = await deps.redis.incrBy(key, 1);
  if (n === 1) await deps.redis.expire(key, 120);
  if (n > RATE_LIMIT_PER_MINUTE) throw new GameError('rate', 'Too many requests. Try again in a minute.', 429);
}

// ---------- day lookup ----------

export async function getCurrentDay(redis: RedisLike): Promise<number> {
  return Number(await redis.get(K.dayCurrent)) || 0;
}

export async function getDay(redis: RedisLike, day: number): Promise<DayRecord> {
  return ((await redis.hGetAll(K.day(day))) ?? {}) as DayRecord;
}

export type DayRef = { day: number; current: number; mode: 'live' | 'archive'; rec: DayRecord };

/** Which day a post belongs to. Posts not created by the rollover fall back to the current day. */
export async function resolveDay(redis: RedisLike, postId: string | null): Promise<DayRef> {
  const current = await getCurrentDay(redis);
  if (current < 1) throw new GameError('no_day', 'Shade is setting up. Try again in a moment.', 503);
  const mapped = postId ? Number(await redis.hGet(K.postDay, postId)) || 0 : 0;
  const day = mapped >= 1 && mapped <= current ? mapped : current;
  const rec = await getDay(redis, day);
  if (rec.ready !== '1') throw new GameError('not_ready', 'Today’s Shade isn’t ready yet. Try again in a moment.', 503);
  return { day, current, mode: day === current ? 'live' : 'archive', rec };
}

export function guessTarget(rec: DayRecord): CellRef {
  return { r: Number(rec.guessR), c: Number(rec.guessC) };
}

/** A day's clue colors, one per group. Older days stored a single color in clueR/clueC. */
export function clueCells(rec: DayRecord): CellRef[] {
  if (rec.clueCells)
    return rec.clueCells
      .split(';')
      .map(parseCellKey)
      .filter((c): c is CellRef => c !== null);
  if (rec.clueR === undefined || rec.clueC === undefined) return [];
  return [{ r: Number(rec.clueR), c: Number(rec.clueC) }];
}

/** Which of a day's clue colors a player gets. Fixed for the day and spread evenly across players. */
export function groupOf(uid: string, day: number, groups: number): number {
  return groups > 1 ? fnv1a(`${uid}:${day}:group`) % groups : 0;
}

/** The clue color a player describes and votes on today. */
export function clueTargetFor(rec: DayRecord, uid: string | null, day: number): CellRef | null {
  const cells = clueCells(rec);
  if (!uid || !cells.length) return null;
  return cells[groupOf(uid, day, cells.length)] ?? null;
}

/**
 * True when the player already saw this day's answer: they guessed yesterday (which is when the clue color
 * is revealed) and were given the clue color that got picked.
 */
export async function sawAnswer(redis: RedisLike, uid: string, day: number, rec: DayRecord): Promise<boolean> {
  if (day <= 1 || rec.fromGroup === undefined || rec.fromGroup === '') return false;
  if (!(await redis.hGet(K.guesses(day - 1), uid))) return false;
  const prev = await getDay(redis, day - 1);
  return groupOf(uid, day - 1, clueCells(prev).length) === Number(rec.fromGroup);
}

export function clueInfo(rec: DayRecord, slot: 1 | 2): ClueInfo | null {
  const text = slot === 1 ? rec.clue1 : rec.clue2;
  if (!text) return null;
  const uids = authorUids(slot === 1 ? rec.clue1AuthorUid : rec.clue2AuthorUid);
  const author = (slot === 1 ? rec.clue1Author : rec.clue2Author) || TEAM_NAME;
  return uids.length > 1 ? { text, author, fromTeam: false, coAuthors: uids.length - 1 } : { text, author, fromTeam: uids.length === 0 };
}

/** A day record stores every author of a merged clue as a comma-separated uid list. */
export function authorUids(field: string | undefined): string[] {
  return (field ?? '').split(',').filter(Boolean);
}

export function seasonFor(rec: DayRecord, deps: Deps): string {
  return seasonOf(rec.dateISO ?? utcDateISO(deps.now()));
}

// ---------- heatmap ----------

export async function heatmap(redis: RedisLike, day: number, final = false): Promise<Heatmap> {
  const raw = (final ? await redis.hGetAll(K.heatFinal(day)) : null) || (await redis.hGetAll(K.heat(day))) || {};
  const cells: Record<string, number> = {};
  let total = 0;
  for (const [k, v] of Object.entries(raw)) {
    const n = Number(v) || 0;
    if (n > 0) {
      cells[k] = n;
      total += n;
    }
  }
  let testLayer: string[] | null = null;
  if (total < TEST_LAYER_THRESHOLD) {
    const seed = await getSeed(redis, day);
    if (seed && seed.testGuesses.length) testLayer = seed.testGuesses;
  }
  return { cells, total, testLayer };
}

// ---------- splash ----------

/** The feed preview: kept light (no heatmap or palette), plus the viewer's result if they've played. */
export async function getSplash(deps: Deps, ctx: Ctx): Promise<Omit<SplashResponse, 'type'>> {
  const { redis } = deps;
  const { day, current, mode, rec } = await resolveDay(redis, ctx.postId);
  const playCount = await redis.hLen(K.guesses(day));
  let mine: SplashResponse['mine'] = null;
  if (mode === 'live') await funnel(redis, day, 'splash_open');
  const g = ctx.uid ? parseJSON<StoredGuess>(await redis.hGet(K.guesses(day), ctx.uid)) : null;
  if (g && ctx.uid) {
    // The streak only means something on today's post.
    const streak = mode === 'live' ? (await currentStreak(redis, ctx.uid, current)).streak : 0;
    mine = { score: g.score, streak };
  }
  return { day, clue: rec.clue1 ?? '', playCount, mode, mine };
}

// ---------- history ----------

export const HISTORY_DAYS = 7;

/** The last few days before today, newest first, with the viewer's score and the color for days they played. */
export async function getHistory(deps: Deps, ctx: Ctx, n = HISTORY_DAYS): Promise<Array<Omit<PastShade, 'url'> & { postId: string }>> {
  const { redis } = deps;
  const current = await getCurrentDay(redis);
  const out: Array<Omit<PastShade, 'url'> & { postId: string }> = [];
  for (let day = current - 1; day >= 1 && out.length < n; day--) {
    const rec = await getDay(redis, day);
    if (!rec.postId) continue;
    const g = ctx.uid ? parseJSON<StoredGuess>(await redis.hGet(K.guesses(day), ctx.uid)) : null;
    const t = guessTarget(rec);
    out.push({
      day,
      clue: rec.clue1 ?? '',
      postId: rec.postId,
      mine: g ? { score: g.score, hex: cellAt(t.r, t.c).hex } : null,
    });
  }
  return out;
}

// ---------- state ----------

/** Percent of the day's other ranked players who scored below `score` (`uid` is left out of the count). */
async function beatPercent(redis: RedisLike, day: number, score: number, uid: string | null): Promise<number | null> {
  const total = await redis.zCard(K.scores(day));
  const self = uid !== null && typeof (await redis.zScore(K.scores(day), uid)) === 'number' ? 1 : 0;
  const others = total - self;
  if (others < 1) return null;
  const below = score > 0 ? (await redis.zRange(K.scores(day), 0, score - 1, { by: 'score' })).length : 0;
  return Math.round((below / others) * 100);
}

async function toGuessResult(redis: RedisLike, day: number, uid: string, g: StoredGuess, target: CellRef): Promise<GuessResult> {
  return {
    r: g.r,
    c: g.c,
    score: g.score,
    peeked: g.peek,
    bullseye: isBullseye(g, target),
    target,
    collected: g.score >= PALETTE_THRESHOLD,
    archive: false,
    unranked: Boolean(g.unranked),
    beat: g.unranked ? null : await beatPercent(redis, day, g.score, uid),
  };
}

export async function getState(deps: Deps, ctx: Ctx): Promise<Omit<StateResponse, 'latestPostUrl'> & { latestPostId: string | null }> {
  const { redis } = deps;
  const { day, current, mode, rec } = await resolveDay(redis, ctx.postId);
  const uid = ctx.uid;
  const season = seasonFor(rec, deps);
  const live = mode === 'live';

  let me: MyProgress = { guess: null, peeked: false, clue: null, voted: false, shared: false };
  if (uid && live) {
    const [g, peek, clueId, votes, shared] = await Promise.all([
      redis.hGet(K.guesses(day), uid),
      redis.hGet(K.peeks(day), uid),
      redis.hGet(K.userClue(day), uid),
      redis.hGet(K.userVotes(day), uid),
      redis.hGet(K.shares(day), uid),
    ]);
    const stored = parseJSON<StoredGuess>(g);
    const clue = clueId ? parseJSON<StoredClue>(await redis.hGet(K.clues(day), clueId)) : null;
    me = {
      guess: stored ? await toGuessResult(redis, day, uid, stored, guessTarget(rec)) : null,
      peeked: peek === '1' || Boolean(stored?.peek),
      clue: clue?.text ?? null,
      voted: Boolean(votes),
      shared: Boolean(shared),
    };
  }

  let archiveWinners: ClueInfo[] | null = null;
  let pastGuess: GuessResult | null = null;
  if (!live) {
    const stored = uid ? parseJSON<StoredGuess>(await redis.hGet(K.guesses(day), uid)) : null;
    // Shown as a past result, not a practice round: no palette animation, worded for that day.
    if (stored && uid) pastGuess = { ...(await toGuessResult(redis, day, uid, stored, guessTarget(rec))), archive: true, collected: false };
    const next = await getDay(redis, day + 1);
    archiveWinners = [clueInfo(next, 1), clueInfo(next, 2)].filter((c): c is ClueInfo => c !== null);
  }

  const [playCount, stats] = await Promise.all([redis.hLen(K.guesses(day)), getStats(redis, uid, current, season)]);
  const now = deps.now();
  const currentRec = live ? rec : await getDay(redis, current);

  return {
    type: 'state',
    day,
    currentDay: current,
    mode,
    dateISO: rec.dateISO ?? '',
    clue1: clueInfo(rec, 1) ?? { text: SEED_MISSING_CLUE, author: TEAM_NAME, fromTeam: true },
    clue2: me.peeked || me.guess || pastGuess ? clueInfo(rec, 2) : null,
    hasClue2: Boolean(rec.clue2),
    playCount,
    // Tomorrow's answer comes from today's clue colors, so only send one after the player has guessed today.
    clueTarget: live && me.guess ? clueTargetFor(rec, uid, day) : null,
    clueColors: clueCells(rec).length,
    unranked: live && uid ? await sawAnswer(redis, uid, day, rec) : false,
    heatmap: me.guess ? await heatmap(redis, day) : pastGuess ? await heatmap(redis, day, true) : null,
    archiveWinners,
    me,
    pastGuess,
    stats,
    loggedIn: Boolean(uid),
    rolloverSoon: nearMidnightUTC(now) || (currentRec.dateISO !== undefined && currentRec.dateISO < utcDateISO(now)),
    latestPostId: live ? null : (currentRec.postId ?? null),
  };
}

// ---------- peek ----------

export async function peek(deps: Deps, ctx: Ctx): Promise<ClueInfo> {
  const { day, mode, rec } = await resolveDay(deps.redis, ctx.postId);
  const clue2 = clueInfo(rec, 2);
  if (!clue2) throw new GameError('no_clue2', 'There’s no second clue today.', 404);
  if (mode === 'live') {
    const uid = requireUser(ctx);
    await rateLimit(deps, uid);
    if (!(await deps.redis.hGet(K.guesses(day), uid))) await deps.redis.hSet(K.peeks(day), { [uid]: '1' });
  }
  return clue2;
}

// ---------- guess ----------

export type GuessOutcome = {
  result: GuessResult;
  heatmap: Heatmap | null;
  clue1: ClueInfo;
  clue2: ClueInfo | null;
  stats: UserStats;
  day: number;
  firstTime: boolean;
  clueTarget: CellRef | null;
};

export async function submitGuess(deps: Deps, ctx: Ctx, r: unknown, c: unknown, archivePeeked = false): Promise<GuessOutcome> {
  if (!isValidCell(r, c)) throw new GameError('bad_cell', 'That cell isn’t on the grid.');
  const cell = { r: r as number, c: c as number };
  const { redis } = deps;
  const { day, current, mode, rec } = await resolveDay(redis, ctx.postId);
  const target = guessTarget(rec);
  const season = seasonFor(rec, deps);
  const clue1 = clueInfo(rec, 1) ?? { text: SEED_MISSING_CLUE, author: TEAM_NAME, fromTeam: true };

  if (mode === 'archive') {
    // Practice: scored for display only, never stored, no streaks.
    const score = finalScore(cell, target, archivePeeked);
    return {
      result: {
        ...cell,
        score,
        peeked: archivePeeked,
        bullseye: isBullseye(cell, target),
        target,
        collected: false,
        archive: true,
        unranked: false,
        beat: await beatPercent(redis, day, score, null),
      },
      heatmap: await heatmap(redis, day, true),
      clue1,
      clue2: clueInfo(rec, 2),
      stats: await getStats(redis, ctx.uid, current, season),
      day,
      firstTime: false,
      clueTarget: null,
    };
  }

  const uid = requireUser(ctx);
  await rateLimit(deps, uid);
  const peeked = (await redis.hGet(K.peeks(day), uid)) === '1';
  const score = finalScore(cell, target, peeked);
  const unranked = await sawAnswer(redis, uid, day, rec);
  const stored: StoredGuess = { ...cell, score, peek: peeked, ts: deps.now().getTime(), ...(unranked ? { unranked } : {}) };
  const firstTime = (await redis.hSetNX(K.guesses(day), uid, JSON.stringify(stored))) === 1;
  const final = firstTime ? stored : (parseJSON<StoredGuess>(await redis.hGet(K.guesses(day), uid)) ?? stored);

  if (firstTime) {
    const bullseye = isBullseye(cell, target);
    if (!unranked) {
      // A player who saw the answer yesterday stays off the heatmap and the boards; streak and palette still count.
      await redis.hIncrBy(K.heat(day), `${cell.r},${cell.c}`, 1);
      await redis.zAdd(K.scores(day), { member: uid, score });
      await redis.zIncrBy(K.lbSeason(season), uid, score);
    }
    if (ctx.username) await redis.hSet(K.names, { [uid]: ctx.username });
    await recordPlay(redis, uid, day, score, bullseye);
    if (score >= PALETTE_THRESHOLD) {
      await redis.hSet(K.palette(uid, season), { [String(day)]: cellAt(target.r, target.c).hex });
    }
    await funnel(redis, day, 'guess_locked');
  }

  return {
    result: await toGuessResult(redis, day, uid, final, target),
    heatmap: await heatmap(redis, day),
    clue1,
    clue2: clueInfo(rec, 2),
    stats: await getStats(redis, uid, current, season),
    day,
    firstTime,
    clueTarget: clueTargetFor(rec, uid, day),
  };
}

// ---------- clue round ----------

export async function submitClue(deps: Deps, ctx: Ctx, raw: unknown): Promise<{ text: string; day: number }> {
  const { redis } = deps;
  const { day, mode, rec } = await resolveDay(redis, ctx.postId);
  if (mode !== 'live') throw new GameError('closed', 'The clue round for this day is closed.', 409);
  const uid = requireUser(ctx);
  await rateLimit(deps, uid);
  const check = validateClue(typeof raw === 'string' ? raw : '');
  if (!check.ok) throw new GameError(`clue_${check.code}`, check.message);
  if (await redis.hGet(K.userClue(day), uid)) throw new GameError('already_clued', 'You already wrote today’s clue.', 409);

  const id = `c${await redis.incrBy(K.clueSeq, 1)}`;
  if ((await redis.hSetNX(K.userClue(day), uid, id)) !== 1) {
    throw new GameError('already_clued', 'You already wrote today’s clue.', 409);
  }
  const clue: StoredClue = {
    text: check.text,
    authorUid: uid,
    authorName: ctx.username ?? 'someone',
    ts: deps.now().getTime(),
    group: groupOf(uid, day, clueCells(rec).length),
  };
  await redis.hSet(K.clues(day), { [id]: JSON.stringify(clue) });
  if (ctx.username) await redis.hSet(K.names, { [uid]: ctx.username });
  await funnel(redis, day, 'clue_submitted');
  return { text: check.text, day };
}

async function allClues(redis: RedisLike, day: number): Promise<Array<{ id: string; clue: StoredClue }>> {
  const h = (await redis.hGetAll(K.clues(day))) ?? {};
  return Object.entries(h)
    .map(([id, raw]) => ({ id, clue: parseJSON<StoredClue>(raw) }))
    .filter((x): x is { id: string; clue: StoredClue } => x.clue !== null);
}

/** Two clues are the same if their words match, ignoring case, punctuation and spacing. */
export function clueKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Clues with the same words, grouped. Each group shows up once in voting under its first clue's id (`id`),
 * collects the votes cast on any of its copies, and credits every author. Team clues never merge with player clues.
 */
export type ClueGroup = {
  id: string;
  ids: string[];
  /** Which clue color it describes. */
  group: number;
  clue: StoredClue;
  authors: Array<{ uid: string; name: string }>;
};

async function clueGroups(redis: RedisLike, day: number): Promise<ClueGroup[]> {
  const clues = (await allClues(redis, day)).sort((a, b) => a.clue.ts - b.clue.ts || a.id.localeCompare(b.id));
  const groups = new Map<string, ClueGroup>();
  for (const x of clues) {
    const group = x.clue.group ?? 0;
    const key = `${group}:${x.clue.fromTeam ? 'team' : 'player'}:${clueKey(x.clue.text)}`;
    const g = groups.get(key);
    if (!g) {
      groups.set(key, {
        id: x.id,
        ids: [x.id],
        group,
        clue: x.clue,
        authors: x.clue.fromTeam ? [] : [{ uid: x.clue.authorUid, name: x.clue.authorName }],
      });
      continue;
    }
    g.ids.push(x.id);
    if (!x.clue.fromTeam && !g.authors.some((a) => a.uid === x.clue.authorUid)) {
      g.authors.push({ uid: x.clue.authorUid, name: x.clue.authorName });
    }
  }
  return [...groups.values()];
}

export async function getVoteChoices(deps: Deps, ctx: Ctx): Promise<Omit<CluesResponse, 'type'>> {
  const { redis } = deps;
  const { day, mode, rec } = await resolveDay(redis, ctx.postId);
  if (mode !== 'live') return { choices: [], closed: true };
  const uid = ctx.uid ?? 'anon';
  const mine = groupOf(uid, day, clueCells(rec).length);
  // Only clues for this player's color, leaving out their own (including when someone else wrote the same words).
  const clues = (await clueGroups(redis, day)).filter((g) => g.group === mine && !g.authors.some((a) => a.uid === ctx.uid));
  const real = clues.filter((x) => !x.clue.fromTeam);
  const team = clues.filter((x) => x.clue.fromTeam);
  const seed = fnv1a(`${uid}:${day}`);
  let picked = seededShuffle(real, seed).slice(0, VOTE_CHOICES);
  if (real.length < 3) picked = [...picked, ...team].slice(0, VOTE_CHOICES);
  const choices: VoteChoice[] = seededShuffle(picked, seed ^ 0x9e3779b9).map((x) => ({
    id: x.id,
    text: x.clue.text,
    fromTeam: Boolean(x.clue.fromTeam),
  }));
  return { choices, closed: false };
}

export async function submitVote(deps: Deps, ctx: Ctx, ids: unknown): Promise<{ votedIds: string[] }> {
  const { redis } = deps;
  const { day, mode, rec } = await resolveDay(redis, ctx.postId);
  if (mode !== 'live') throw new GameError('closed', 'Voting for this day is closed.', 409);
  const uid = requireUser(ctx);
  await rateLimit(deps, uid);
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > MAX_VOTES || !ids.every((x) => typeof x === 'string')) {
    throw new GameError('bad_vote', `Pick 1 or ${MAX_VOTES} clues.`);
  }
  const groups = await clueGroups(redis, day);
  const picked = [...new Set(ids as string[])].map((id) => groups.find((g) => g.ids.includes(id)));
  if (picked.some((g) => !g)) throw new GameError('bad_vote', 'That clue is no longer available.', 404);
  const mine = groupOf(uid, day, clueCells(rec).length);
  if (picked.some((g) => g?.group !== mine)) throw new GameError('bad_vote', 'You can only vote on clues for your color.');
  if (picked.some((g) => g?.authors.some((a) => a.uid === uid))) throw new GameError('own_clue', 'You can’t vote for your own clue.');
  // Votes go to each group's first clue, so two copies of one clue count as one pick.
  const unique = [...new Set(picked.map((g) => g?.id ?? ''))];

  if ((await redis.hSetNX(K.userVotes(day), uid, JSON.stringify(unique))) !== 1) {
    throw new GameError('already_voted', 'You already voted today.', 409);
  }
  for (const id of unique) await redis.zIncrBy(K.clueVotes(day), id, 1);
  await funnel(redis, day, 'vote_cast');
  return { votedIds: unique };
}

/** Rank a day's clue groups: votes desc, player clues before team clues, then earliest first. */
export async function rankClues(redis: RedisLike, day: number): Promise<Array<ClueGroup & { votes: number }>> {
  const groups = await clueGroups(redis, day);
  const scored = await Promise.all(
    groups.map(async (g) => {
      const votes = await Promise.all(g.ids.map((id) => redis.zScore(K.clueVotes(day), id)));
      return { ...g, votes: votes.reduce<number>((sum, v) => sum + (v ?? 0), 0) };
    })
  );
  return scored.sort(
    (a, b) =>
      b.votes - a.votes ||
      Number(Boolean(a.clue.fromTeam)) - Number(Boolean(b.clue.fromTeam)) ||
      a.clue.ts - b.clue.ts ||
      a.id.localeCompare(b.id)
  );
}

// ---------- me / results ----------

async function topRows(redis: RedisLike, key: string, n = 10, uid: string | null = null): Promise<LeaderRow[]> {
  const rows = await redis.zRange(key, 0, n - 1, { by: 'rank', reverse: true });
  if (!rows.length) return [];
  const names = await redis.hMGet(
    K.names,
    rows.map((r) => r.member)
  );
  return rows.map((r, i) => ({ name: names[i] ?? 'someone', score: Math.round(r.score), ...(r.member === uid ? { me: true } : {}) }));
}

async function myRow(redis: RedisLike, key: string, ctx: Ctx): Promise<LeaderRow | null> {
  if (!ctx.uid) return null;
  const score = await redis.zScore(key, ctx.uid);
  if (typeof score !== 'number') return null;
  const name = ctx.username ?? (await redis.hGet(K.names, ctx.uid)) ?? 'you';
  return { name, score: Math.round(score), me: true };
}

async function rankOf(redis: RedisLike, key: string, uid: string): Promise<number | null> {
  const [rank, card] = await Promise.all([redis.zRank(key, uid), redis.zCard(key)]);
  return rank === undefined ? null : card - rank;
}

export async function yesterdayClueStats(redis: RedisLike, uid: string, today: number): Promise<ClueStats | null> {
  const y = today - 1;
  if (y < 1) return null;
  const clueId = await redis.hGet(K.userClue(y), uid);
  if (!clueId) return null;
  const all = await rankClues(redis, y);
  const group = all.find((x) => x.ids.includes(clueId))?.group;
  // Rank only against clues for the same color. Team clues count too, since they compete for the same votes.
  const ranked = all.filter((x) => x.group === group);
  const idx = ranked.findIndex((x) => x.ids.includes(clueId));
  const mine = ranked[idx];
  if (!mine) return null;
  const next = await getDay(redis, today);
  // Older days had one color, so it was always the one picked.
  const colorPicked = next.fromGroup === undefined ? true : next.fromGroup === String(mine.group);
  const slot: 1 | 2 | null = next.clue1Id === mine.id ? 1 : next.clue2Id === mine.id ? 2 : null;
  let played: ClueStats['played'] = null;
  if (slot) {
    const guesses = Object.values((await redis.hGetAll(K.guesses(today))) ?? {})
      .map((g) => parseJSON<StoredGuess>(g))
      .filter((g): g is StoredGuess => g !== null)
      .filter((g) => !g.unranked && (slot === 1 || g.peek));
    const avg = guesses.length ? guesses.reduce((s, g) => s + g.score, 0) / guesses.length : 0;
    played = { slot, guesses: guesses.length, avgScore: Math.round(avg) };
  }
  return {
    day: y,
    text: mine.clue.text,
    votes: mine.votes,
    rank: idx + 1,
    totalClues: ranked.length,
    colorPicked,
    played,
  };
}

export async function getMe(deps: Deps, ctx: Ctx): Promise<Omit<MeResponse, 'type' | 'flair'>> {
  const { redis } = deps;
  const current = await getCurrentDay(redis);
  const rec = await getDay(redis, current);
  const season = seasonFor(rec, deps);
  const uid = ctx.uid;
  const [stats, seasonTop, cluesmithTop, seasonMe, cluesmithMe, todayTop, todayMe] = await Promise.all([
    getStats(redis, uid, current, season),
    topRows(redis, K.lbSeason(season), 5, uid),
    topRows(redis, K.lbCluesmith(season), 5, uid),
    myRow(redis, K.lbSeason(season), ctx),
    myRow(redis, K.lbCluesmith(season), ctx),
    topRows(redis, K.scores(current), 5, uid),
    myRow(redis, K.scores(current), ctx),
  ]);
  return {
    stats,
    seasonTop,
    cluesmithTop,
    seasonMe,
    cluesmithMe,
    todayTop,
    todayMe,
    todayRank: uid ? await rankOf(redis, K.scores(current), uid) : null,
    seasonRank: uid ? await rankOf(redis, K.lbSeason(season), uid) : null,
    cluesmithRank: uid ? await rankOf(redis, K.lbCluesmith(season), uid) : null,
    yesterdayClue: uid ? await yesterdayClueStats(redis, uid, current) : null,
  };
}

export async function getResults(deps: Deps, day: number): Promise<Omit<ResultsResponse, 'type'>> {
  const { redis } = deps;
  const current = await getCurrentDay(redis);
  if (!Number.isInteger(day) || day < 1 || day >= current) {
    throw new GameError('not_final', 'Results are available once a day is over.', 404);
  }
  const rec = await getDay(redis, day);
  const next = await getDay(redis, day + 1);
  return {
    day,
    heatmap: await heatmap(redis, day, true),
    target: rec.guessR !== undefined ? guessTarget(rec) : null,
    clue1: clueInfo(rec, 1) ?? { text: SEED_MISSING_CLUE, author: TEAM_NAME, fromTeam: true },
    clue2: clueInfo(rec, 2),
    winners: [clueInfo(next, 1), clueInfo(next, 2)].filter((c): c is ClueInfo => c !== null),
    top: await topRows(redis, K.scores(day)),
  };
}

// ---------- share ----------

export async function prepareShare(deps: Deps, ctx: Ctx): Promise<{ text: string; pinnedCommentId: string; day: number }> {
  const { redis } = deps;
  const { day, current, mode, rec } = await resolveDay(redis, ctx.postId);
  if (mode !== 'live') throw new GameError('closed', 'Sharing is only open on today’s Shade.', 409);
  const uid = requireUser(ctx);
  await rateLimit(deps, uid);
  const g = parseJSON<StoredGuess>(await redis.hGet(K.guesses(day), uid));
  if (!g) throw new GameError('no_guess', 'Lock in a guess first.', 409);
  if (!rec.pinnedCommentId) throw new GameError('no_thread', 'The results thread isn’t ready yet.', 503);
  if ((await redis.hSetNX(K.shares(day), uid, String(deps.now().getTime()))) !== 1) {
    throw new GameError('already_shared', 'You already shared today’s result.', 409);
  }
  const stats = await getStats(redis, uid, current, seasonFor(rec, deps));
  const text = shareMarkdown({
    day,
    score: g.score,
    peeked: g.peek,
    bullseye: isBullseye(g, guessTarget(rec)),
    streak: stats.streak,
    clue: rec.clue1 ?? '',
  });
  return { text, pinnedCommentId: rec.pinnedCommentId, day };
}

export async function undoShare(redis: RedisLike, day: number, uid: string): Promise<void> {
  await redis.hDel(K.shares(day), [uid]);
}

// ---------- moderation ----------

/** Every Shade's stored day record fields that say when it went up, oldest first. */
export async function listDaysForMod(
  redis: RedisLike,
  current: number
): Promise<Array<{ day: number; dateISO: string | null; prevDate: string | null; postId: string | null }>> {
  const days = Array.from({ length: Math.max(0, current) }, (_, i) => i + 1);
  const rows = await Promise.all(days.map((n) => redis.hMGet(K.day(n), ['dateISO', 'prevDate', 'postId'])));
  return days.map((day, i) => {
    const [dateISO = null, prevDate = null, postId = null] = rows[i] ?? [];
    return { day, dateISO, prevDate, postId };
  });
}

export async function listCluesForMod(redis: RedisLike, day: number): Promise<Array<{ id: string; label: string }>> {
  const ranked = await rankClues(redis, day);
  const colors = new Set(ranked.map((x) => x.group)).size;
  return ranked
    .filter((x) => !x.clue.fromTeam)
    .map((x) => ({
      id: x.id,
      label:
        `“${x.clue.text}” by ${x.authors.map((a) => `u/${a.name}`).join(', ')} (${x.votes} vote${x.votes === 1 ? '' : 's'}` +
        (colors > 1 ? `, color ${x.group + 1})` : ')'),
    }));
}

/** Remove a clue, every copy with the same words, and their votes. Ballots keep the ids but they no longer count. */
export async function removeClue(redis: RedisLike, day: number, clueId: string): Promise<boolean> {
  const group = (await clueGroups(redis, day)).find((g) => g.ids.includes(clueId));
  if (!group) return false;
  await redis.hDel(K.clues(day), group.ids);
  await redis.zRem(K.clueVotes(day), group.ids);
  return true;
}
