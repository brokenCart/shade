import { getCurrentDay, getDay } from './game';
import { K } from './keys';
import { seasonOf, utcDateISO } from './time';
import type { RedisLike } from './types';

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
  for (let day = 1; day <= last; day++) {
    keys.push(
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
      K.funnel(day)
    );
  }
  for (const season of seasons) keys.push(K.lbSeason(season), K.lbCluesmith(season));
  for (const uid of uids) {
    keys.push(K.user(uid));
    for (const season of seasons) keys.push(K.palette(uid, season));
  }
  for (let i = 0; i < keys.length; i += 100) await redis.del(...keys.slice(i, i + 100));

  return { days: current, postsDeleted, commentsDeleted, failed };
}
