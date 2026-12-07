import { beforeEach, describe, expect, it } from 'vitest';
import { cellKey, gridDistance } from '../../shared/grid';
import { createFakeRedis } from '../test/fakeRedis';
import { getDay, getState, submitClue, submitGuess, submitVote, peek, SEED_MISSING_CLUE } from './game';
import { K } from './keys';
import { finalizeDay, runRollover } from './rollover';
import { loadSeedIntoRedis, parseSeedFile } from './seed';
import type { Deps, RedditOps } from './types';

function setup(nowISO = '2026-12-08T00:00:05Z') {
  const fake = createFakeRedis();
  let now = new Date(nowISO);
  const deps: Deps = { redis: fake.redis, now: () => now };
  const posts: string[] = [];
  const comments: string[] = [];
  const reddit: RedditOps = {
    async createDayPost({ day }) {
      const postId = `t3_day${day}_${posts.length}`;
      posts.push(postId);
      return { postId };
    },
    async createPinnedComment({ postId }) {
      const commentId = `t1_${postId}`;
      comments.push(commentId);
      return { commentId };
    },
  };
  return {
    ...fake,
    deps,
    reddit,
    posts,
    comments,
    setNow: (iso: string) => {
      now = new Date(iso);
    },
  };
}

const SEED = {
  days: [
    { day: 1, target: 'F-14', clue1: 'Old swimming pool', clue2: 'Hospital scrubs', testGuesses: ['F-13', 'E-14'] },
    { day: 2, target: 'C-5', clue1: 'Ripe banana', clue2: 'School bus', extraClues: ['Rubber duck'] },
    { day: 3, target: 'H-20', clue1: 'Wet cement', clue2: '' },
  ],
};

describe('runRollover', () => {
  let t: ReturnType<typeof setup>;
  beforeEach(async () => {
    t = setup();
    await loadSeedIntoRedis(t.redis, parseSeedFile(SEED));
  });

  it('creates Shade #1 on install from the seed, with a pinned comment', async () => {
    const res = await runRollover(t.deps, t.reddit, { source: 'install' });
    expect(res).toMatchObject({ status: 'created', day: 1 });
    const d1 = await getDay(t.redis, 1);
    expect(d1).toMatchObject({ guessR: '5', guessC: '13', clue1: 'Old swimming pool', clue2: 'Hospital scrubs', ready: '1' });
    expect(d1.clue1AuthorUid).toBe('');
    // Clue target for day 1 = seed for day 2's guess round.
    expect([d1.clueR, d1.clueC]).toEqual(['2', '4']);
    expect(t.posts).toHaveLength(1);
    expect(d1.pinnedCommentId).toBe(t.comments[0]);
    expect(await t.redis.get(K.dayCurrent)).toBe('1');
    expect(await t.redis.hGet(K.postDay, t.posts[0] ?? '')).toBe('1');
  });

  it('seeds team clues for the vote round from tomorrow’s seed', async () => {
    await runRollover(t.deps, t.reddit, { source: 'install' });
    const clues = await t.redis.hGetAll(K.clues(1));
    expect(Object.values(clues).map((c) => JSON.parse(c).text)).toEqual(['Ripe banana', 'School bus', 'Rubber duck']);
  });

  it('is idempotent: installing twice or re-submitting the same day does nothing extra', async () => {
    await runRollover(t.deps, t.reddit, { source: 'install' });
    expect(await runRollover(t.deps, t.reddit, { source: 'install' })).toMatchObject({ status: 'exists' });
    expect(await runRollover(t.deps, t.reddit, { source: 'menu', expectedDay: 2 })).toMatchObject({ status: 'created', day: 2 });
    expect(await runRollover(t.deps, t.reddit, { source: 'menu', expectedDay: 2 })).toMatchObject({ status: 'exists', day: 2 });
    expect(t.posts).toHaveLength(2);
    expect(t.comments).toHaveLength(2);
  });

  it('only one of two concurrent runs creates the day', async () => {
    const results = await Promise.all([
      runRollover(t.deps, t.reddit, { source: 'install' }),
      runRollover(t.deps, t.reddit, { source: 'menu', expectedDay: 1 }),
    ]);
    expect(results.filter((r) => r.status === 'created')).toHaveLength(1);
    expect(t.posts).toHaveLength(1);
  });

  it('cron does nothing if today already rolled over', async () => {
    await runRollover(t.deps, t.reddit, { source: 'install' });
    expect(await runRollover(t.deps, t.reddit, { source: 'cron' })).toMatchObject({ status: 'skipped' });
    t.setNow('2026-12-09T00:00:03Z');
    expect(await runRollover(t.deps, t.reddit, { source: 'cron' })).toMatchObject({ status: 'created', day: 2 });
    expect(await runRollover(t.deps, t.reddit, { source: 'cron' })).toMatchObject({ status: 'skipped' });
  });

  it('carries yesterday’s top-voted player clue into the next guess round', async () => {
    await runRollover(t.deps, t.reddit, { source: 'install' });
    const postId = t.posts[0] ?? null;
    const alice = { uid: 't2_alice', username: 'alice', postId };
    const bob = { uid: 't2_bob', username: 'bob', postId };
    const cara = { uid: 't2_cara', username: 'cara', postId };
    await submitClue(t.deps, alice, 'Banana peel');
    await submitClue(t.deps, bob, 'Rubber boots');
    const aliceId = await t.redis.hGet(K.userClue(1), 't2_alice');
    const bobId = await t.redis.hGet(K.userClue(1), 't2_bob');
    await submitVote(t.deps, cara, [bobId]);
    await submitVote(t.deps, alice, [bobId]);
    await submitVote(t.deps, bob, [aliceId]);

    await runRollover(t.deps, t.reddit, { source: 'menu', expectedDay: 2 });
    const d2 = await getDay(t.redis, 2);
    expect(d2).toMatchObject({ clue1: 'Rubber boots', clue1Author: 'bob', clue1AuthorUid: 't2_bob', clue2: 'Banana peel' });
    expect([d2.guessR, d2.guessC]).toEqual(['2', '4']); // = day 1's clue target
  });

  it('breaks vote ties by earliest submission and ranks player clues above team clues', async () => {
    await runRollover(t.deps, t.reddit, { source: 'install' });
    const postId = t.posts[0] ?? null;
    await submitClue(t.deps, { uid: 't2_a', username: 'a', postId }, 'First idea');
    t.setNow('2026-12-08T00:10:00Z');
    await submitClue(t.deps, { uid: 't2_b', username: 'b', postId }, 'Second idea');
    await runRollover(t.deps, t.reddit, { source: 'menu', expectedDay: 2 });
    expect(await getDay(t.redis, 2)).toMatchObject({ clue1: 'First idea', clue2: 'Second idea' });
  });

  it('falls back to the seed when there are fewer than two player clues', async () => {
    await runRollover(t.deps, t.reddit, { source: 'install' });
    await submitClue(t.deps, { uid: 't2_a', username: 'a', postId: t.posts[0] ?? null }, 'Lemon drop');
    await runRollover(t.deps, t.reddit, { source: 'menu', expectedDay: 2 });
    expect(await getDay(t.redis, 2)).toMatchObject({ clue1: 'Lemon drop', clue2: 'Ripe banana', clue2AuthorUid: '' });
  });

  it('uses a clearly-marked placeholder when there is no clue and no seed', async () => {
    const bare = setup();
    await runRollover(bare.deps, bare.reddit, { source: 'install' });
    expect((await getDay(bare.redis, 1)).clue1).toBe(SEED_MISSING_CLUE);
  });

  it('picks random clue targets away from recent targets and yesterday', async () => {
    const bare = setup();
    for (let d = 1; d <= 20; d++) {
      await runRollover(bare.deps, bare.reddit, { source: 'menu', expectedDay: d });
      const rec = await getDay(bare.redis, d);
      const guess = { r: Number(rec.guessR), c: Number(rec.guessC) };
      const clue = { r: Number(rec.clueR), c: Number(rec.clueC) };
      expect(gridDistance(guess, clue)).toBeGreaterThan(2);
      const earlier = [];
      for (let e = 1; e < d; e++) {
        const er = await getDay(bare.redis, e);
        earlier.push(cellKey(Number(er.clueR), Number(er.clueC)));
      }
      expect(earlier).not.toContain(cellKey(clue.r, clue.c));
    }
  });

  it('retries a run that crashed after creating the post without posting twice', async () => {
    let fail = true;
    const flaky: RedditOps = {
      createDayPost: t.reddit.createDayPost,
      async createPinnedComment(input) {
        if (fail) throw new Error('reddit down');
        return t.reddit.createPinnedComment(input);
      },
    };
    await expect(runRollover(t.deps, flaky, { source: 'install' })).rejects.toThrow('reddit down');
    expect(await runRollover(t.deps, flaky, { source: 'install' })).toMatchObject({ status: 'busy' });
    t.setNow('2026-12-08T00:30:00Z'); // lock is now stale
    fail = false;
    expect(await runRollover(t.deps, flaky, { source: 'install' })).toMatchObject({ status: 'created', day: 1 });
    expect(t.posts).toHaveLength(1);
    expect(t.comments).toHaveLength(1);
  });
});

describe('merged clues', () => {
  it('names the first author, counts the others, and credits every author', async () => {
    const t = setup();
    await loadSeedIntoRedis(t.redis, parseSeedFile(SEED));
    await runRollover(t.deps, t.reddit, { source: 'install' });
    const p1 = t.posts[0] ?? null;
    await submitClue(t.deps, { uid: 't2_a', username: 'a', postId: p1 }, 'Banana peel');
    t.setNow('2026-12-08T00:10:00Z');
    await submitClue(t.deps, { uid: 't2_b', username: 'b', postId: p1 }, 'banana peel');
    await runRollover(t.deps, t.reddit, { source: 'menu', expectedDay: 2 });

    const d2 = await getDay(t.redis, 2);
    expect(d2).toMatchObject({ clue1: 'Banana peel', clue1Author: 'a', clue1AuthorUid: 't2_a,t2_b' });
    const p2 = t.posts[1] ?? null;
    const state = await getState(t.deps, { uid: 't2_p', username: 'p', postId: p2 });
    expect(state.clue1).toEqual({ text: 'Banana peel', author: 'a', fromTeam: false, coAuthors: 1 });

    await submitGuess(t.deps, { uid: 't2_p', username: 'p', postId: p2 }, 2, 4); // bullseye on day 2
    await finalizeDay(t.redis, 2);
    expect(await t.redis.zScore(K.lbCluesmith('2026-12'), 't2_a')).toBe(100);
    expect(await t.redis.zScore(K.lbCluesmith('2026-12'), 't2_b')).toBe(100);
  });
});

describe('finalizeDay', () => {
  it('credits the clue #1 author for plain guesses and splits peek guesses', async () => {
    const t = setup();
    await loadSeedIntoRedis(t.redis, parseSeedFile(SEED));
    await runRollover(t.deps, t.reddit, { source: 'install' });
    // Pretend day 1's clues were written by players.
    await t.redis.hSet(K.day(1), { clue1AuthorUid: 't2_w1', clue2AuthorUid: 't2_w2' });
    const postId = t.posts[0] ?? null;
    await submitGuess(t.deps, { uid: 't2_p1', username: 'p1', postId }, 5, 13); // bullseye, 100
    await peek(t.deps, { uid: 't2_p2', username: 'p2', postId });
    await submitGuess(t.deps, { uid: 't2_p2', username: 'p2', postId }, 5, 13); // 70 with peek

    expect(await finalizeDay(t.redis, 1)).toBe(true);
    expect(await finalizeDay(t.redis, 1)).toBe(false); // once only
    expect(await t.redis.zScore(K.lbCluesmith('2026-12'), 't2_w1')).toBe(135);
    expect(await t.redis.zScore(K.lbCluesmith('2026-12'), 't2_w2')).toBe(35);
    expect(await t.redis.hGetAll(K.heatFinal(1))).toEqual({ '5,13': '2' });
  });
});
