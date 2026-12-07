import type { PaletteSwatch, SeasonDay, UserStats } from '../../shared/api';
import { K } from './keys';
import type { RedisLike, UserRecord } from './types';

export function parseUser(h: Record<string, string> | undefined | null): UserRecord {
  const n = (v: string | undefined) => (v ? Number(v) || 0 : 0);
  return {
    streak: n(h?.streak),
    bestStreak: n(h?.bestStreak),
    lastPlayedDay: n(h?.lastPlayedDay),
    played: n(h?.played),
    totalScore: n(h?.totalScore),
    bullseyes: n(h?.bullseyes),
  };
}

/**
 * Streak rule (spec §5): guessing on day N when lastPlayedDay == N−1 increments the streak;
 * a gap resets it to 1. Replaying the same day leaves it unchanged.
 */
export function nextStreak(user: UserRecord, day: number): number {
  if (user.lastPlayedDay === day) return user.streak;
  if (user.lastPlayedDay === day - 1) return user.streak + 1;
  return 1;
}

/** Streak as it should be *displayed* on day `today` (it lapses if yesterday was missed). */
export function displayStreak(user: UserRecord, today: number): number {
  return user.lastPlayedDay >= today - 1 ? user.streak : 0;
}

export async function recordPlay(
  redis: RedisLike,
  uid: string,
  day: number,
  score: number,
  bullseye: boolean
): Promise<UserRecord> {
  const user = parseUser(await redis.hGetAll(K.user(uid)));
  const streak = nextStreak(user, day);
  const updated: UserRecord = {
    streak,
    bestStreak: Math.max(user.bestStreak, streak),
    lastPlayedDay: Math.max(user.lastPlayedDay, day),
    played: user.played + 1,
    totalScore: user.totalScore + score,
    bullseyes: user.bullseyes + (bullseye ? 1 : 0),
  };
  await redis.hSet(K.user(uid), {
    streak: String(updated.streak),
    bestStreak: String(updated.bestStreak),
    lastPlayedDay: String(updated.lastPlayedDay),
    played: String(updated.played),
    totalScore: String(updated.totalScore),
    bullseyes: String(updated.bullseyes),
  });
  return updated;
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
  const user = parseUser(await redis.hGetAll(K.user(uid)));
  return {
    streak: displayStreak(user, today),
    bestStreak: user.bestStreak,
    played: user.played,
    bullseyes: user.bullseyes,
    palette: await getPalette(redis, uid, season),
    seasonDays: await getSeasonDays(redis, today, season),
    season,
  };
}
