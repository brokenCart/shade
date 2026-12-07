import { flairText } from '../../shared/ranks';
import { GameError, getCurrentDay, getDay, requireUser, seasonFor, type Ctx } from './game';
import { K } from './keys';
import type { Deps, FlairOps, RedisLike } from './types';
import { displayStreak, parseUser } from './users';

/** The flair a player would get right now: their streak and this month's crayon rank. */
export async function currentFlair(deps: Deps, uid: string): Promise<string> {
  const { redis } = deps;
  const current = await getCurrentDay(redis);
  const season = seasonFor(await getDay(redis, current), deps);
  const [user, points] = await Promise.all([redis.hGetAll(K.user(uid)), redis.zScore(K.lbSeason(season), uid)]);
  return flairText(displayStreak(parseUser(user), current), typeof points === 'number' ? points : 0);
}

export async function flairOn(redis: RedisLike, uid: string): Promise<boolean> {
  return (await redis.hGet(K.user(uid), 'flair')) === '1';
}

/** Turn the streak flair on (and set it now) or off (and clear it). Only the player can do this, and only for themselves. */
export async function setFlairPref(deps: Deps, ctx: Ctx, on: unknown, ops: FlairOps): Promise<{ on: boolean; text: string }> {
  const uid = requireUser(ctx);
  if (typeof on !== 'boolean') throw new GameError('bad_flair', 'Say whether to turn the flair on or off.');
  if (!ctx.username) throw new GameError('no_username', 'Couldn’t find your username. Try again in a moment.', 503);
  const text = await currentFlair(deps, uid);
  try {
    if (on) await ops.set(ctx.username, text);
    else await ops.remove(ctx.username);
  } catch (e) {
    console.error('[shade] flair change failed', e);
    throw new GameError('flair_failed', 'Reddit didn’t allow the flair change. A mod may need to turn on user flair here.', 503);
  }
  await deps.redis.hSet(K.user(uid), { flair: on ? '1' : '0' });
  return { on, text };
}

/** After a guess: refresh the flair of players who turned it on. Never throws, since the guess itself already counted. */
export async function refreshFlair(deps: Deps, ctx: Ctx, ops: FlairOps): Promise<void> {
  try {
    if (!ctx.uid || !ctx.username || !(await flairOn(deps.redis, ctx.uid))) return;
    await ops.set(ctx.username, await currentFlair(deps, ctx.uid));
  } catch (e) {
    console.error('[shade] flair update failed', e);
  }
}
