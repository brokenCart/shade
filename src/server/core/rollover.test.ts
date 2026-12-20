import { beforeEach, describe, expect, it } from 'vitest';
import { cellKey, gridDistance, parseCellKey, type Cell } from '../../shared/grid';
import { createFakeRedis } from '../test/fakeRedis';
import { namesIn } from '../test/groups';
import { CLUE_GROUPS } from '../../shared/rules';
import { clueCells, getDay, getState, submitClue, submitGuess, submitVote, peek, SEED_MISSING_CLUE } from './game';
import { K } from './keys';
import { finalizeDay, runRollover } from './rollover';
import { deleteLatestDay, resetGame } from './reset';
import { loadSeedIntoRedis, parseSeedFile } from './seed';
import type { Deps, RedditOps } from './types';

function setup(nowISO = '2026-12-08T00:00:05Z') {
  const fake = createFakeRedis();
  let now = new Date(nowISO);
  const deps: Deps = { redis: fake.redis, now: () => now, clueGroupsFor: () => CLUE_GROUPS };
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
    // Four clue colors for day 1. Color 0 = the seed for day 2's guess round.
    expect(clueCells(d1)).toHaveLength(4);
    expect(clueCells(d1)[0]).toEqual({ r: 2, c: 4 });
    expect(d1.fromGroup).toBe('');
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
    const [aliceName = '', bobName = '', caraName = ''] = namesIn(0, 1, 3);
    const as = (name: string) => ({ uid: `t2_${name}`, username: name, postId });
    await submitClue(t.deps, as(aliceName), 'Banana peel');
    await submitClue(t.deps, as(bobName), 'Rubber boots');
    const aliceId = await t.redis.hGet(K.userClue(1), `t2_${aliceName}`);
    const bobId = await t.redis.hGet(K.userClue(1), `t2_${bobName}`);
    await submitVote(t.deps, as(caraName), [bobId]);
    await submitVote(t.deps, as(aliceName), [bobId]);
    await submitVote(t.deps, as(bobName), [aliceId]);

    await runRollover(t.deps, t.reddit, { source: 'menu', expectedDay: 2 });
    const d2 = await getDay(t.redis, 2);
    expect(d2).toMatchObject({
      clue1: 'Rubber boots',
      clue1Author: bobName,
      clue1AuthorUid: `t2_${bobName}`,
      clue2: 'Banana peel',
      fromGroup: '0',
    });
    expect([d2.guessR, d2.guessC]).toEqual(['2', '4']); // = day 1's clue target
  });

  it('breaks vote ties by earliest submission and ranks player clues above team clues', async () => {
    await runRollover(t.deps, t.reddit, { source: 'install' });
    const postId = t.posts[0] ?? null;
    const [a = '', b = ''] = namesIn(0, 1, 2);
    await submitClue(t.deps, { uid: `t2_${a}`, username: a, postId }, 'First idea');
    t.setNow('2026-12-08T00:10:00Z');
    await submitClue(t.deps, { uid: `t2_${b}`, username: b, postId }, 'Second idea');
    await runRollover(t.deps, t.reddit, { source: 'menu', expectedDay: 2 });
    expect(await getDay(t.redis, 2)).toMatchObject({ clue1: 'First idea', clue2: 'Second idea' });
  });

  it('lets a team clue win when players vote it above their own clues', async () => {
    await runRollover(t.deps, t.reddit, { source: 'install' });
    const postId = t.posts[0] ?? null;
    const [a = '', b = '', c = '', d = ''] = namesIn(0, 1, 4);
    const as = (name: string) => ({ uid: `t2_${name}`, username: name, postId });
    await submitClue(t.deps, as(a), 'First idea');
    await submitClue(t.deps, as(b), 'Second idea');
    const aId = await t.redis.hGet(K.userClue(1), `t2_${a}`);
    await submitVote(t.deps, as(c), ['team3', aId]); // team3 = "Rubber duck", the seed's extra clue
    await submitVote(t.deps, as(d), ['team3']);
    await runRollover(t.deps, t.reddit, { source: 'menu', expectedDay: 2 });
    expect(await getDay(t.redis, 2)).toMatchObject({
      clue1: 'Rubber duck',
      clue1AuthorUid: '',
      clue2: 'First idea',
      clue2AuthorUid: `t2_${a}`,
    });
  });

  it('uses each clue text once when a player and the team wrote the same words', async () => {
    await runRollover(t.deps, t.reddit, { source: 'install' });
    const postId = t.posts[0] ?? null;
    const [a = '', b = ''] = namesIn(0, 1, 2);
    await submitClue(t.deps, { uid: `t2_${a}`, username: a, postId }, 'ripe banana!');
    await submitVote(t.deps, { uid: `t2_${b}`, username: b, postId }, ['team1']); // team1 = "Ripe banana"
    await runRollover(t.deps, t.reddit, { source: 'menu', expectedDay: 2 });
    expect(await getDay(t.redis, 2)).toMatchObject({ clue1: 'Ripe banana', clue2: 'School bus' });
  });

  it('falls back to the seed when there are fewer than two player clues', async () => {
    await runRollover(t.deps, t.reddit, { source: 'install' });
    const [a = ''] = namesIn(0, 1, 1);
    await submitClue(t.deps, { uid: `t2_${a}`, username: a, postId: t.posts[0] ?? null }, 'Lemon drop');
    await runRollover(t.deps, t.reddit, { source: 'menu', expectedDay: 2 });
    expect(await getDay(t.redis, 2)).toMatchObject({ clue1: 'Lemon drop', clue2: 'Ripe banana', clue2AuthorUid: '' });
  });

  it('uses a clearly-marked placeholder when there is no clue and no seed', async () => {
    const bare = setup();
    await runRollover(bare.deps, bare.reddit, { source: 'install' });
    expect((await getDay(bare.redis, 1)).clue1).toBe(SEED_MISSING_CLUE);
  });

  it('starts the seed over after its last day', async () => {
    for (let d = 1; d <= 8; d++) await runRollover(t.deps, t.reddit, { source: 'menu', expectedDay: d });
    const clue1s: Array<string | undefined> = [];
    for (let d = 1; d <= 8; d++) clue1s.push((await getDay(t.redis, d)).clue1);
    const cycle = ['Old swimming pool', 'Ripe banana', 'Wet cement'];
    expect(clue1s).toEqual([...cycle, ...cycle, ...cycle.slice(0, 2)]);
    // The colors and the vote round's team clues come round again too.
    expect(await getDay(t.redis, 5)).toMatchObject({ guessR: '2', guessC: '4', clue2: 'School bus' });
    const clues = await t.redis.hGetAll(K.clues(4));
    expect(Object.values(clues).map((c) => JSON.parse(c).text)).toEqual(['Ripe banana', 'School bus', 'Rubber duck']);
  });

  it('uses the seed’s color when yesterday went up before there was a seed', async () => {
    const bare = setup();
    await runRollover(bare.deps, bare.reddit, { source: 'install' });
    await loadSeedIntoRedis(bare.redis, parseSeedFile(SEED));
    await runRollover(bare.deps, bare.reddit, { source: 'menu', expectedDay: 2 });
    expect(await getDay(bare.redis, 2)).toMatchObject({
      guessR: '2',
      guessC: '4',
      clue1: 'Ripe banana',
      clue2: 'School bus',
      fromGroup: '',
    });
  });

  it('picks clue colors apart from each other, from today’s answer, and from recent answers', async () => {
    const bare = setup();
    const answers: string[] = [];
    for (let d = 1; d <= 20; d++) {
      await runRollover(bare.deps, bare.reddit, { source: 'menu', expectedDay: d });
      const rec = await getDay(bare.redis, d);
      const guess = { r: Number(rec.guessR), c: Number(rec.guessC) };
      expect(answers).not.toContain(cellKey(guess.r, guess.c));
      answers.push(cellKey(guess.r, guess.c));
      const cells = clueCells(rec);
      expect(cells).toHaveLength(4);
      for (const [i, cell] of cells.entries()) {
        expect(gridDistance(guess, cell)).toBeGreaterThan(2);
        expect(answers).not.toContain(cellKey(cell.r, cell.c));
        for (const other of cells.slice(i + 1)) expect(gridDistance(cell, other)).toBeGreaterThan(2);
      }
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

describe('clue colors per day', () => {
  it('uses 2 colors while yesterday had fewer than 30 players, and 4 after that', async () => {
    const t = setup();
    const deps: Deps = { redis: t.redis, now: t.deps.now };
    await loadSeedIntoRedis(t.redis, parseSeedFile(SEED));
    await runRollover(deps, t.reddit, { source: 'install' });
    expect(clueCells(await getDay(t.redis, 1))).toHaveLength(2);

    const p1 = t.posts[0] ?? null;
    for (let i = 0; i < 29; i++) await submitGuess(deps, { uid: `t2_g${i}`, username: `g${i}`, postId: p1 }, 0, i);
    await runRollover(deps, t.reddit, { source: 'menu', expectedDay: 2 });
    expect(clueCells(await getDay(t.redis, 2))).toHaveLength(2);

    const p2 = t.posts[1] ?? null;
    for (let i = 0; i < 30; i++) await submitGuess(deps, { uid: `t2_h${i}`, username: `h${i}`, postId: p2 }, 1, i);
    await runRollover(deps, t.reddit, { source: 'menu', expectedDay: 3 });
    expect(clueCells(await getDay(t.redis, 3))).toHaveLength(4);
  });
});

describe('merged clues', () => {
  it('names the first author, counts the others, and credits every author', async () => {
    const t = setup();
    await loadSeedIntoRedis(t.redis, parseSeedFile(SEED));
    await runRollover(t.deps, t.reddit, { source: 'install' });
    const p1 = t.posts[0] ?? null;
    const [a = '', b = ''] = namesIn(0, 1, 2);
    await submitClue(t.deps, { uid: `t2_${a}`, username: a, postId: p1 }, 'Banana peel');
    t.setNow('2026-12-08T00:10:00Z');
    await submitClue(t.deps, { uid: `t2_${b}`, username: b, postId: p1 }, 'banana peel');
    await runRollover(t.deps, t.reddit, { source: 'menu', expectedDay: 2 });

    const d2 = await getDay(t.redis, 2);
    expect(d2).toMatchObject({ clue1: 'Banana peel', clue1Author: a, clue1AuthorUid: `t2_${a},t2_${b}` });
    const p2 = t.posts[1] ?? null;
    const state = await getState(t.deps, { uid: 't2_p', username: 'p', postId: p2 });
    expect(state.clue1).toEqual({ text: 'Banana peel', author: a, fromTeam: false, coAuthors: 1 });

    await submitGuess(t.deps, { uid: 't2_p', username: 'p', postId: p2 }, 2, 4); // bullseye on day 2
    await finalizeDay(t.redis, 2);
    // One guess counts as an average over 5: 100 / 5.
    expect(await t.redis.zScore(K.lbCluesmith('2026-12'), `t2_${a}`)).toBe(20);
    expect(await t.redis.zScore(K.lbCluesmith('2026-12'), `t2_${b}`)).toBe(20);
  });
});

describe('several clue colors', () => {
  const day1 = async () => {
    const t = setup();
    await loadSeedIntoRedis(t.redis, parseSeedFile(SEED));
    await runRollover(t.deps, t.reddit, { source: 'install' });
    const p1 = t.posts[0] ?? null;
    const as = (name: string, postId = p1) => ({ uid: `t2_${name}`, username: name, postId });
    return { t, p1, as, cells: clueCells(await getDay(t.redis, 1)) };
  };

  it('makes the answer one of the colors that got player clues, with that color’s best clue', async () => {
    const { t, as, cells } = await day1();
    const [one = ''] = namesIn(1, 1, 1, 'one');
    const [two = ''] = namesIn(2, 1, 1, 'two');
    await submitClue(t.deps, as(one), 'Taxi roof');
    await submitClue(t.deps, as(two), 'Wet moss');
    await runRollover(t.deps, t.reddit, { source: 'menu', expectedDay: 2 });
    const d2 = await getDay(t.redis, 2);
    const picked = Number(d2.fromGroup);
    expect([1, 2]).toContain(picked);
    expect({ r: Number(d2.guessR), c: Number(d2.guessC) }).toEqual(cells[picked]);
    expect(d2.clue1).toBe(picked === 1 ? 'Taxi roof' : 'Wet moss');
    // The other color's clue isn't used as clue #2, and color 0's seed doesn't match this answer.
    expect(d2.clue2).toBe('');
  });

  it('falls back to color 0 (the seed) when nobody wrote a clue', async () => {
    const { t, cells } = await day1();
    await runRollover(t.deps, t.reddit, { source: 'menu', expectedDay: 2 });
    const d2 = await getDay(t.redis, 2);
    expect(d2).toMatchObject({ fromGroup: '0', clue1: 'Ripe banana', clue2: 'School bus' });
    expect({ r: Number(d2.guessR), c: Number(d2.guessC) }).toEqual(cells[0]);
  });

  it('keeps players who were shown the answer yesterday off the boards, heatmap and clue credit', async () => {
    const { t, as } = await day1();
    const [saw = '', writer = ''] = namesIn(1, 1, 2, 's');
    const [other = ''] = namesIn(2, 1, 1, 'o');
    // Day 1: both players guess (which reveals their clue color). The writer's clue makes color 1 the answer.
    await submitGuess(t.deps, as(saw), 5, 13);
    await submitGuess(t.deps, as(other), 5, 13);
    await submitClue(t.deps, as(writer), 'Taxi roof');
    t.setNow('2026-12-09T00:00:05Z');
    await runRollover(t.deps, t.reddit, { source: 'cron', expectedDay: 2 });
    const d2 = await getDay(t.redis, 2);
    expect(d2.fromGroup).toBe('1');
    const p2 = t.posts[1] ?? null;
    const answer: Cell = parseCellKey(`${d2.guessR},${d2.guessC}`) ?? { r: 0, c: 0 };

    expect((await getState(t.deps, as(saw, p2))).unranked).toBe(true);
    expect((await getState(t.deps, as(other, p2))).unranked).toBe(false);
    // The writer never guessed on day 1, so they were never shown the color.
    expect((await getState(t.deps, as(writer, p2))).unranked).toBe(false);

    const sawOut = await submitGuess(t.deps, as(saw, p2), answer.r, answer.c);
    expect(sawOut.result).toMatchObject({ score: 100, unranked: true });
    expect(sawOut.stats.streak).toBe(2); // the streak still counts
    await submitGuess(t.deps, as(other, p2), answer.r, answer.c);

    expect(await t.redis.zScore(K.lbSeason('2026-12'), `t2_${saw}`)).toBe(100); // day 1 only
    expect(await t.redis.zScore(K.lbSeason('2026-12'), `t2_${other}`)).toBe(200);
    expect((await t.redis.hGetAll(K.heat(2))) ?? {}).toEqual({ [`${answer.r},${answer.c}`]: '1' });
    await finalizeDay(t.redis, 2);
    expect(await t.redis.zScore(K.lbCluesmith('2026-12'), `t2_${writer}`)).toBe(20); // only the ranked guess, averaged over 5
  });
});

describe('finalizeDay', () => {
  it('gives each clue its average credit per guess, splitting peek guesses', async () => {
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
    // Clue #1: (100 + 35) over at least 5 guesses. Clue #2: 35 from the one peek, over 5.
    expect(await t.redis.zScore(K.lbCluesmith('2026-12'), 't2_w1')).toBe(27);
    expect(await t.redis.zScore(K.lbCluesmith('2026-12'), 't2_w2')).toBe(7);
    expect(await t.redis.hGetAll(K.heatFinal(1))).toEqual({ '5,13': '2' });
  });

  it('caps a clue at 100 a day however many players guess from it', async () => {
    const t = setup();
    await loadSeedIntoRedis(t.redis, parseSeedFile(SEED));
    await runRollover(t.deps, t.reddit, { source: 'install' });
    await t.redis.hSet(K.day(1), { clue1AuthorUid: 't2_w1' });
    const postId = t.posts[0] ?? null;
    for (let i = 0; i < 12; i++) await submitGuess(t.deps, { uid: `t2_p${i}`, username: `p${i}`, postId }, 5, 13);
    await finalizeDay(t.redis, 1);
    expect(await t.redis.zScore(K.lbCluesmith('2026-12'), 't2_w1')).toBe(100);
  });
});

describe('resetGame', () => {
  let t: ReturnType<typeof setup>;
  beforeEach(async () => {
    t = setup();
    await loadSeedIntoRedis(t.redis, parseSeedFile(SEED));
  });

  /** Every key with data in it, other than the seed and rate limits (those expire within a minute). */
  const leftovers = () =>
    [
      ...[...t.strings.keys()],
      ...[...t.hashes].filter(([, m]) => m.size).map(([k]) => k),
      ...[...t.zsets].filter(([, m]) => m.size).map(([k]) => k),
    ].filter((k) => !k.startsWith('seed:') && !k.startsWith('rate:'));

  async function playTwoDays() {
    await runRollover(t.deps, t.reddit, { source: 'install' });
    const [a = '', b = ''] = namesIn(0, 1, 2);
    const as = (name: string, postId: string | null) => ({ uid: `t2_${name}`, username: name, postId });
    const p1 = t.posts[0] ?? null;
    await submitGuess(t.deps, as(a, p1), 5, 13);
    await submitClue(t.deps, as(a, p1), 'Lemon drop');
    await submitVote(t.deps, as(b, p1), [await t.redis.hGet(K.userClue(1), `t2_${a}`)]);
    t.setNow('2026-12-09T00:00:03Z');
    await runRollover(t.deps, t.reddit, { source: 'cron' });
    await submitGuess(t.deps, as(b, t.posts[1] ?? null), 2, 4);
    await peek(t.deps, as(a, t.posts[1] ?? null));
  }

  it('deletes every post, its pinned comment and all game data but keeps the seed', async () => {
    await playTwoDays();
    expect(leftovers().length).toBeGreaterThan(10);
    const deleted: string[] = [];
    const del = async (id: string) => void deleted.push(id);
    const res = await resetGame(t.redis, { deletePost: del, deleteComment: del }, t.deps.now());
    expect(res).toEqual({ days: 2, postsDeleted: 2, commentsDeleted: 2, failed: 0 });
    expect(deleted.sort()).toEqual([...t.posts, ...t.comments].sort());
    expect(leftovers()).toEqual([]);
    expect(await t.redis.hGetAll(K.seed(1))).not.toEqual({});

    // The next rollover starts over at Shade #1, from the seed.
    expect(await runRollover(t.deps, t.reddit, { source: 'menu', expectedDay: 1 })).toMatchObject({ status: 'created', day: 1 });
    expect(await getDay(t.redis, 1)).toMatchObject({ clue1: 'Old swimming pool' });
  });

  it('still clears the data when a post can’t be deleted', async () => {
    await playTwoDays();
    const res = await resetGame(
      t.redis,
      {
        deletePost: async (id) => {
          if (id === t.posts[0]) throw new Error('gone');
        },
        deleteComment: async () => {},
      },
      t.deps.now()
    );
    expect(res).toEqual({ days: 2, postsDeleted: 1, commentsDeleted: 2, failed: 1 });
    expect(leftovers()).toEqual([]);
  });
});

describe('deleteLatestDay', () => {
  it('deletes only the latest Shade, takes its guesses back, and lets it be created again', async () => {
    const t = setup();
    await loadSeedIntoRedis(t.redis, parseSeedFile(SEED));
    await runRollover(t.deps, t.reddit, { source: 'install' });
    const as = (name: string, postId: string | undefined) => ({ uid: `t2_${name}`, username: name, postId: postId ?? null });
    await submitGuess(t.deps, as('both', t.posts[0]), 5, 13); // bullseye on day 1
    const userBefore = await t.redis.hGetAll(K.user('t2_both'));
    const boardBefore = await t.redis.zScore(K.lbSeason('2026-12'), 't2_both');
    t.setNow('2026-12-09T00:00:03Z');
    await runRollover(t.deps, t.reddit, { source: 'cron' });
    const d2 = await getDay(t.redis, 2);
    await submitGuess(t.deps, as('both', t.posts[1]), Number(d2.guessR), Number(d2.guessC));
    await submitGuess(t.deps, as('new', t.posts[1]), Number(d2.guessR), Number(d2.guessC));
    expect(await t.redis.hGetAll(K.user('t2_both'))).toMatchObject({ played: '2', streak: '2' });

    const deleted: string[] = [];
    const del = async (id: string) => void deleted.push(id);
    const ops = { deletePost: del, deleteComment: del };
    expect(await deleteLatestDay(t.redis, ops, 1)).toEqual({ status: 'changed', current: 2 }); // not the latest
    expect(deleted).toEqual([]);
    expect(await deleteLatestDay(t.redis, ops, 2)).toEqual({ status: 'deleted', day: 2, failed: 0 });
    expect(await deleteLatestDay(t.redis, ops, 2)).toEqual({ status: 'changed', current: 1 }); // submitted twice
    expect(deleted.sort()).toEqual([t.posts[1], t.comments[1]].sort());

    expect(await t.redis.hGetAll(K.user('t2_both'))).toEqual(userBefore);
    expect(await t.redis.zScore(K.lbSeason('2026-12'), 't2_both')).toBe(boardBefore);
    expect(await t.redis.zScore(K.lbSeason('2026-12'), 't2_new')).toBeUndefined();
    expect(await t.redis.hGetAll(K.user('t2_new'))).toMatchObject({ streak: '0', played: '0', totalScore: '0', bullseyes: '0' });
    expect(Object.keys(await t.redis.hGetAll(K.palette('t2_both', '2026-12')))).toEqual(['1']);
    expect((await getState(t.deps, as('both', t.posts[0]))).day).toBe(1);
    expect(await getDay(t.redis, 2)).toEqual({});

    expect(await runRollover(t.deps, t.reddit, { source: 'menu', expectedDay: 2 })).toMatchObject({ status: 'created', day: 2 });
    expect(await getDay(t.redis, 2)).toMatchObject({ clue1: 'Ripe banana', clue2: 'School bus', ready: '1' });
  });
});
