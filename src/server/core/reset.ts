import { cellKey, isBullseye } from '../../shared/grid';
import { getCurrentDay, getDay, guessTarget, parseJSON } from './game';
import { dayKeys, K } from './keys';
import { seasonOf, utcDateISO } from './time';
import type { RedisLike, StoredGuess } from './types';
import { parseUser, rebuildStreak } from './users';

export type ResetResult = { days: number; postsDeleted: number; commentsDeleted: number; failed: number };

/** Reddit deletes the reset needs. A deleted post's page and comments stay up, so pinned comments go separately. */
export type ResetOps = {
  deletePost: (postId: string) => Promise<void>;
  deleteComment: (commentId: string) => Promise<void>;
};

/**
 * Moderator reset: delete every Shade post, its pinned comment and all game data, so the next rollover creates
 * Shade #1. Seed days stay, so the seed doesn't need reloading. Rate-limit keys expire on their own.
 */
export async function resetGame(redis: RedisLike, ops: ResetOps, now: Date): Promise<ResetResult> {
  const current = await getCurrentDay(redis);
  // One past today too, in case a rollover was interrupted after it started writing.
  const last = current + 1;

  const postIds = new Set(Object.keys((await redis.hGetAll(K.postDay)) ?? {}));
  const commentIds = new Set<string>();
  const uids = new Set(Object.keys((await redis.hGetAll(K.names)) ?? {}));
  const seasons = new Set([seasonOf(utcDateISO(now))]);

  for (let day = 1; day <= last; day++) {
    const rec = await getDay(redis, day);
    if (rec.postId) postIds.add(rec.postId);
    if (rec.pinnedCommentId) commentIds.add(rec.pinnedCommentId);
    if (rec.dateISO) seasons.add(seasonOf(rec.dateISO));
    for (const key of [K.guesses(day), K.userClue(day), K.userVotes(day)]) {
      for (const uid of Object.keys((await redis.hGetAll(key)) ?? {})) uids.add(uid);
    }
  }

  // Something that can't be deleted (already gone, or a Reddit error) doesn't stop the reset; the mod is told the count.
  let failed = 0;
  const tryDelete = async (id: string, del: (id: string) => Promise<void>): Promise<boolean> => {
    try {
      await del(id);
      return true;
    } catch (error) {
      console.error('[reset] could not delete', id, error);
      failed++;
      return false;
    }
  };
  let commentsDeleted = 0;
  for (const id of commentIds) if (await tryDelete(id, ops.deleteComment)) commentsDeleted++;
  let postsDeleted = 0;
  for (const id of postIds) if (await tryDelete(id, ops.deletePost)) postsDeleted++;

  const keys: string[] = [K.dayCurrent, K.postDay, K.names, K.clueSeq, K.recentTargets];
  for (let day = 1; day <= last; day++) keys.push(...dayKeys(day));
  for (const season of seasons) keys.push(K.lbSeason(season), K.lbCluesmith(season));
  for (const uid of uids) {
    keys.push(K.user(uid));
    for (const season of seasons) keys.push(K.palette(uid, season));
  }
  for (let i = 0; i < keys.length; i += 100) await redis.del(...keys.slice(i, i + 100));

  return { days: current, postsDeleted, commentsDeleted, failed };
}

export type DeleteLatestResult = { status: 'deleted'; day: number; failed: number } | { status: 'changed'; current: number };

/**
 * Moderator: delete only the latest Shade (its post, pinned comment and data) and take its guesses back out of
 * players' stats, so the next rollover creates that day again. The Shade before it is live until then.
 * Does nothing unless `expectedDay` is still the latest, so submitting twice never deletes a second Shade.
 */
export async function deleteLatestDay(redis: RedisLike, ops: ResetOps, expectedDay: number): Promise<DeleteLatestResult> {
  const current = await getCurrentDay(redis);
  if (current < 1 || expectedDay !== current) return { status: 'changed', current };
  const rec = await getDay(redis, current);

  // Something Reddit can't delete (say, already gone) doesn't stop the rest; the mod is told the count.
  let failed = 0;
  const tryDelete = async (id: string | undefined, del: (id: string) => Promise<void>) => {
    if (!id) return;
    try {
      await del(id);
    } catch (error) {
      console.error('[delete-latest] could not delete', id, error);
      failed++;
    }
  };
  await tryDelete(rec.pinnedCommentId, ops.deleteComment);
  await tryDelete(rec.postId, ops.deletePost);

  const target = guessTarget(rec);
  const season = seasonOf(rec.dateISO ?? '');
  for (const [uid, raw] of Object.entries((await redis.hGetAll(K.guesses(current))) ?? {})) {
    const g = parseJSON<StoredGuess>(raw);
    // Removing the guess first means a retry after a crash never takes the same score off twice.
    if ((await redis.hDel(K.guesses(current), [uid])) !== 1 || !g) continue;
    const user = parseUser(await redis.hGetAll(K.user(uid)));
    const { streak, bestStreak, lastPlayedDate } = await rebuildStreak(redis, uid, current - 1);
    await redis.hSet(K.user(uid), {
      streak: String(streak),
      bestStreak: String(bestStreak),
      lastPlayedDate,
      played: String(Math.max(0, user.played - 1)),
      totalScore: String(Math.max(0, user.totalScore - g.score)),
      bullseyes: String(Math.max(0, user.bullseyes - (isBullseye(g, target) ? 1 : 0))),
    });
    await redis.hDel(K.palette(uid, season), [String(current)]);
    if (!g.unranked && (await redis.zIncrBy(K.lbSeason(season), uid, -g.score)) <= 0) await redis.zRem(K.lbSeason(season), [uid]);
  }

  if (rec.postId) await redis.hDel(K.postDay, [rec.postId]);
  await redis.zRem(K.recentTargets, [cellKey(target.r, target.c)]);
  await redis.set(K.dayCurrent, String(current - 1));
  await redis.del(...dayKeys(current));
  return { status: 'deleted', day: current, failed };
}
