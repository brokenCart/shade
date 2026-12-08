import { describe, expect, it } from 'vitest';
import { createFakeRedis } from '../test/fakeRedis';
import { CLUE_GROUPS } from '../../shared/rules';
import { refreshFlair, setFlairPref } from './flair';
import { GameError, submitGuess, type Ctx } from './game';
import { K } from './keys';
import { runRollover } from './rollover';
import { loadSeedIntoRedis, parseSeedFile } from './seed';
import type { Deps, FlairOps, RedditOps } from './types';

const SEED = {
  days: [
    { day: 1, target: 'F-14', clue1: 'Old swimming pool', clue2: 'Hospital scrubs' },
    { day: 2, target: 'C-5', clue1: 'Ripe banana', clue2: 'School bus' },
  ],
};

async function setup() {
  const { redis } = createFakeRedis();
  let now = new Date('2026-12-08T09:00:00Z');
  const deps: Deps = { redis, now: () => now, clueGroupsFor: () => CLUE_GROUPS };
  let n = 0;
  const reddit: RedditOps = {
    createDayPost: async ({ day }) => ({ postId: `t3_d${day}_${n++}` }),
    createPinnedComment: async ({ postId }) => ({ commentId: `t1_${postId}` }),
  };
  await loadSeedIntoRedis(redis, parseSeedFile(SEED));
  await runRollover(deps, reddit, { source: 'install' });
  const post = async (day: number) => (await redis.hGet(K.day(day), 'postId')) ?? null;
  const set: Array<[string, string]> = [];
  const removed: string[] = [];
  const ops: FlairOps = {
    set: async (u, t) => void set.push([u, t]),
    remove: async (u) => void removed.push(u),
  };
  return { redis, deps, reddit, post, ops, set, removed, setNow: (iso: string) => (now = new Date(iso)) };
}

describe('streak flair', () => {
  it('is off until the player turns it on, then follows their streak and rank', async () => {
    const t = await setup();
    const alice: Ctx = { uid: 't2_alice', username: 'alice', postId: await t.post(1) };
    await submitGuess(t.deps, alice, 5, 13);
    await refreshFlair(t.deps, alice, t.ops);
    expect(t.set).toEqual([]); // never set without opting in

    expect(await setFlairPref(t.deps, alice, true, t.ops)).toEqual({ on: true, text: '🔥1 · Doodler' });
    expect(t.set).toEqual([['alice', '🔥1 · Doodler']]);

    t.setNow('2026-12-09T09:00:00Z');
    await runRollover(t.deps, t.reddit, { source: 'menu', expectedDay: 2 });
    const day2: Ctx = { ...alice, postId: await t.post(2) };
    await submitGuess(t.deps, day2, 2, 4);
    await refreshFlair(t.deps, day2, t.ops);
    expect(t.set.at(-1)).toEqual(['alice', '🔥2 · Doodler']);

    await setFlairPref(t.deps, alice, false, t.ops);
    expect(t.removed).toEqual(['alice']);
    await refreshFlair(t.deps, day2, t.ops);
    expect(t.set).toHaveLength(2);
  });

  it('needs a signed-in player and a clear on/off', async () => {
    const t = await setup();
    await expect(setFlairPref(t.deps, { uid: null, username: null, postId: null }, true, t.ops)).rejects.toBeInstanceOf(GameError);
    await expect(setFlairPref(t.deps, { uid: 't2_a', username: 'a', postId: null }, 'yes', t.ops)).rejects.toBeInstanceOf(GameError);
  });

  it('keeps the guess when Reddit refuses the flair', async () => {
    const t = await setup();
    const bob: Ctx = { uid: 't2_bob', username: 'bob', postId: await t.post(1) };
    await t.redis.hSet(K.user('t2_bob'), { flair: '1' });
    await submitGuess(t.deps, bob, 5, 13);
    const failing: FlairOps = { set: async () => Promise.reject(new Error('403')), remove: async () => undefined };
    await expect(refreshFlair(t.deps, bob, failing)).resolves.toBeUndefined();
    await expect(setFlairPref(t.deps, bob, true, failing)).rejects.toMatchObject({ code: 'flair_failed' });
  });
});
