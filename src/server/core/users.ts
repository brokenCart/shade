import type { PaletteSwatch, SeasonDay, UserStats } from '../../shared/api';
import { K } from './keys';
import type { RedisLike, UserRecord } from './types';

export function parseUser(h: Record<string, string> | undefined | null): UserRecord {
  const n = (v: string | undefined) => (v ? Number(v) || 0 : 0);
  return {
    streak: n(h?.streak),
    bestStreak: n(h?.bestStreak),
    lastPlayedDate: h?.lastPlayedDate ?? '',
    played: n(h?.played),
    totalScore: n(h?.totalScore),
    bullseyes: n(h?.bullseyes),
  };
}

/** A Shade's UTC date, which is what streaks count. A Shade with no date counts as a date of its own. */
export function shadeDate(dateISO: string | null | undefined, day: number): string {
  return dateISO || `#${day}`;
}

/** Where Shade `day` sits in the run of dates: its own date, and the latest earlier date that had a Shade. */
export type StreakDates = { date: string; prev: string };

/**
 * The latest date before `date` that had a Shade, for Shade `day` (which is on `date`). The rollover stores
 * this on each Shade as `prevDate`; only Shades from before that need the walk back past same-date Shades.
 */
export async function prevShadeDate(redis: RedisLike, day: number, date: string): Promise<string> {
  if (day <= 1) return '';
  const [dateISO, prevDate] = await redis.hMGet(K.day(day - 1), ['dateISO', 'prevDate']);
  const before = shadeDate(dateISO, day - 1);
  if (before !== date) return before;
  return typeof prevDate === 'string' ? prevDate : prevShadeDate(redis, day - 1, date);
}

export async function streakDates(redis: RedisLike, day: number): Promise<StreakDates> {
  const [dateISO, prevDate] = await redis.hMGet(K.day(day), ['dateISO', 'prevDate']);
  const date = shadeDate(dateISO, day);
  return { date, prev: typeof prevDate === 'string' ? prevDate : await prevShadeDate(redis, day, date) };
}

/**
 * Streak rule: a streak counts dates, not Shades. Playing on the date after the last date you played
 * adds one; more Shades on a date you've already played leave it unchanged; missing a date resets it to 1.
 * Dates with no Shade at all (say, a missed rollover) are skipped over, so they never break a streak.
 */
export function nextStreak(user: UserRecord, at: StreakDates): number {
  if (user.lastPlayedDate === at.date) return user.streak;
  if (at.prev && user.lastPlayedDate === at.prev) return user.streak + 1;
  return 1;
}

/** Streak as it should be *displayed* while the current Shade is up (it lapses once a date is missed). */
export function displayStreak(user: UserRecord, at: StreakDates): number {
  return user.lastPlayedDate && (user.lastPlayedDate === at.date || user.lastPlayedDate === at.prev) ? user.streak : 0;
}

/**
 * Rebuilds a streak from the guesses on Shades 1..`upTo`. Records from before streaks counted dates
 * have no `lastPlayedDate` (and may have counted two Shades on one date as two days), so they are rebuilt once.
 */
export async function rebuildStreak(
  redis: RedisLike,
  uid: string,
  upTo: number
): Promise<Pick<UserRecord, 'streak' | 'bestStreak' | 'lastPlayedDate'>> {
  const days = Array.from({ length: Math.max(0, upTo) }, (_, i) => i + 1);
  const [dates, guesses] = await Promise.all([
    Promise.all(days.map((n) => redis.hGet(K.day(n), 'dateISO'))),
    Promise.all(days.map((n) => redis.hGet(K.guesses(n), uid))),
  ]);
  // Shades go up in date order, so each date's Shades sit next to each other.
  const runOfDates: Array<{ date: string; played: boolean }> = [];
  for (const [i, n] of days.entries()) {
    const date = shadeDate(dates[i], n);
    const played = Boolean(guesses[i]);
    const last = runOfDates.at(-1);
    if (last && last.date === date) last.played ||= played;
    else runOfDates.push({ date, played });
  }
  let streak = 0;
  let bestStreak = 0;
  let lastPlayedDate = '';
  let run = 0;
  for (const { date, played } of runOfDates) {
    run = played ? run + 1 : 0;
    if (!played) continue;
    streak = run;
    bestStreak = Math.max(bestStreak, run);
    lastPlayedDate = date;
  }
  return { streak, bestStreak, lastPlayedDate };
}

/** A player's record, rebuilding an old one's streak (and saving it) the first time it's read. */
export async function loadUser(redis: RedisLike, uid: string, current: number): Promise<UserRecord> {
  const user = parseUser(await redis.hGetAll(K.user(uid)));
  if (user.played === 0 || user.lastPlayedDate) return user;
  const rebuilt = { ...user, ...(await rebuildStreak(redis, uid, current)) };
  if (rebuilt.lastPlayedDate) {
    await redis.hSet(K.user(uid), {
      streak: String(rebuilt.streak),
      bestStreak: String(rebuilt.bestStreak),
      lastPlayedDate: rebuilt.lastPlayedDate,
    });
  }
  return rebuilt;
}

export async function recordPlay(
  redis: RedisLike,
  uid: string,
  day: number,
  score: number,
  bullseye: boolean
): Promise<UserRecord> {
  const [user, at] = await Promise.all([loadUser(redis, uid, day), streakDates(redis, day)]);
  const streak = nextStreak(user, at);
  const updated: UserRecord = {
    streak,
    bestStreak: Math.max(user.bestStreak, streak),
    lastPlayedDate: at.date,
    played: user.played + 1,
    totalScore: user.totalScore + score,
    bullseyes: user.bullseyes + (bullseye ? 1 : 0),
  };
  await redis.hSet(K.user(uid), {
    streak: String(updated.streak),
    bestStreak: String(updated.bestStreak),
    lastPlayedDate: updated.lastPlayedDate,
    played: String(updated.played),
    totalScore: String(updated.totalScore),
    bullseyes: String(updated.bullseyes),
  });
  return updated;
}

/** The streak a player has right now, while Shade `current` is up. */
export async function currentStreak(redis: RedisLike, uid: string, current: number): Promise<{ user: UserRecord; streak: number }> {
  const [user, at] = await Promise.all([loadUser(redis, uid, current), streakDates(redis, current)]);
  return { user, streak: displayStreak(user, at) };
}

export async function getPalette(redis: RedisLike, uid: string, season: string): Promise<PaletteSwatch[]> {
  const h = await redis.hGetAll(K.palette(uid, season));
  return Object.entries(h ?? {})
    .map(([day, hex]) => ({ day: Number(day), hex }))
    .sort((a, b) => a.day - b.day);
}

/** How far back to look for this season's Shades (a month, plus room for extra mod rollovers). */
const SEASON_LOOKBACK = 62;

/** The Shades posted this season (by their `dateISO`), oldest first, with the day of the month each went up. */
export async function getSeasonDays(redis: RedisLike, today: number, season: string): Promise<SeasonDay[]> {
  const days = Array.from({ length: Math.min(today, SEASON_LOOKBACK) }, (_, i) => today - i);
  const dates = await Promise.all(days.map((n) => redis.hGet(K.day(n), 'dateISO')));
  return days
    .map((day, i) => ({ day, dateISO: dates[i] ?? '' }))
    .filter((x) => x.dateISO.slice(0, 7) === season)
    .map((x) => ({ day: x.day, date: Number(x.dateISO.slice(8, 10)) }))
    .reverse();
}

export async function getStats(redis: RedisLike, uid: string | null, today: number, season: string): Promise<UserStats> {
  if (!uid) return { streak: 0, bestStreak: 0, played: 0, bullseyes: 0, palette: [], seasonDays: [], season };
  const { user, streak } = await currentStreak(redis, uid, today);
  return {
    streak,
    bestStreak: user.bestStreak,
    played: user.played,
    bullseyes: user.bullseyes,
    palette: await getPalette(redis, uid, season),
    seasonDays: await getSeasonDays(redis, today, season),
    season,
  };
}
