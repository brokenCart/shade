import { beforeEach, describe, expect, it } from 'vitest';
import { createFakeRedis } from '../test/fakeRedis';
import { namesIn } from '../test/groups';
import { CLUE_GROUPS } from '../../shared/rules';
import {
  clueCells,
  GameError,
  getDay,
  getHistory,
  getMe,
  getSplash,
  getState,
  getVoteChoices,
  listCluesForMod,
  listDaysForMod,
  peek,
  rankClues,
  removeClue,
  prepareShare,
  submitClue,
  submitGuess,
  submitVote,
  yesterdayClueStats,
  type Ctx,
} from './game';
import { K } from './keys';
import { runRollover } from './rollover';
import { loadSeedIntoRedis, parseSeedFile } from './seed';
import type { Deps, RedditOps } from './types';
import { displayStreak, getSeasonDays, getStats, nextStreak, parseUser, streakDates } from './users';

const SEED = {
  days: [
    { day: 1, target: 'F-14', clue1: 'Old swimming pool', clue2: 'Hospital scrubs', testGuesses: ['F-13'] },
    { day: 2, target: 'C-5', clue1: 'Ripe banana', clue2: 'School bus' },
  ],
};

async function world() {
  const fake = createFakeRedis();
  let now = new Date('2026-12-08T09:00:00Z');
  const deps: Deps = { redis: fake.redis, now: () => now, clueGroupsFor: () => CLUE_GROUPS };
  let n = 0;
  const reddit: RedditOps = {
    createDayPost: async ({ day }) => ({ postId: `t3_d${day}_${n++}` }),
    createPinnedComment: async ({ postId }) => ({ commentId: `t1_${postId}` }),
  };
  await loadSeedIntoRedis(fake.redis, parseSeedFile(SEED));
  await runRollover(deps, reddit, { source: 'install' });
  const post1 = (await fake.redis.hGet(K.day(1), 'postId')) ?? null;
  const user = (name: string, postId = post1): Ctx => ({ uid: `t2_${name}`, username: name, postId });
  /** Rolls over to the next Shade, on the next date unless `sameDate` (an extra mod rollover). */
  const nextDay = async (sameDate = false) => {
    const cur = Number(await fake.redis.get(K.dayCurrent));
    if (!sameDate) now = new Date(now.getTime() + 86_400_000);
    await runRollover(deps, reddit, { source: 'menu', expectedDay: cur + 1 });
    return (await fake.redis.hGet(K.day(cur + 1), 'postId')) ?? null;
  };
  return { ...fake, deps, user, post1, nextDay, setNow: (iso: string) => (now = new Date(iso)) };
}

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return e instanceof GameError ? e.code : String(e);
  }
};

describe('streak math', () => {
  const u = (streak: number, lastPlayedDate: string) => ({ ...parseUser({}), streak, lastPlayedDate });
  const at = (date: string, prev: string) => ({ date, prev });
  it('increments on the next date with a Shade', () => expect(nextStreak(u(3, '2026-12-09'), at('2026-12-10', '2026-12-09'))).toBe(4));
  it('resets after a missed date', () => expect(nextStreak(u(3, '2026-12-08'), at('2026-12-10', '2026-12-09'))).toBe(1));
  it('starts at 1', () => expect(nextStreak(u(0, ''), at('2026-12-08', ''))).toBe(1));
  it('does not change for another Shade on the same date', () =>
    expect(nextStreak(u(3, '2026-12-10'), at('2026-12-10', '2026-12-09'))).toBe(3));
  it('skips over dates that had no Shade', () => expect(nextStreak(u(3, '2026-12-07'), at('2026-12-10', '2026-12-07'))).toBe(4));
  it('displays 0 once a date is missed', () => {
    expect(displayStreak(u(5, '2026-12-09'), at('2026-12-10', '2026-12-09'))).toBe(5);
    expect(displayStreak(u(5, '2026-12-10'), at('2026-12-10', '2026-12-09'))).toBe(5);
    expect(displayStreak(u(5, '2026-12-08'), at('2026-12-10', '2026-12-09'))).toBe(0);
    expect(displayStreak(u(0, ''), at('2026-12-10', ''))).toBe(0);
  });
});

describe('hidden target', () => {
  it('never appears in state before the guess', async () => {
    const w = await world();
    const state = await getState(w.deps, w.user('alice'));
    const json = JSON.stringify(state);
    expect(state.me.guess).toBeNull();
    expect(state.clue2).toBeNull();
    expect(state.heatmap).toBeNull();
    expect(json).not.toMatch(/guessR|guessC|"target"/);
  });

  it('keeps tomorrow’s color (the clue round target) hidden until the guess, even when logged out', async () => {
    const w = await world();
    expect((await getState(w.deps, w.user('alice'))).clueTarget).toBeNull();
    expect((await getState(w.deps, { uid: null, username: null, postId: w.post1 })).clueTarget).toBeNull();
    await submitGuess(w.deps, w.user('alice'), 5, 12);
    expect((await getState(w.deps, w.user('alice'))).clueTarget).not.toBeNull();
  });

  it('appears after the guess, with clue #2 and the heatmap', async () => {
    const w = await world();
    await submitGuess(w.deps, w.user('alice'), 5, 12);
    const state = await getState(w.deps, w.user('alice'));
    expect(state.me.guess?.target).toEqual({ r: 5, c: 13 });
    expect(state.clue2?.text).toBe('Hospital scrubs');
    expect(state.heatmap?.total).toBe(1);
    expect(state.heatmap?.testLayer).toEqual(['5,12']); // labeled seed layer while < 5 real guesses
  });
});

describe('guess', () => {
  let w: Awaited<ReturnType<typeof world>>;
  beforeEach(async () => {
    w = await world();
  });

  it('scores a bullseye and collects the swatch', async () => {
    const out = await submitGuess(w.deps, w.user('alice'), 5, 13);
    expect(out.result).toMatchObject({ score: 100, bullseye: true, collected: true });
    expect(out.stats.palette).toHaveLength(1);
    expect(out.stats.streak).toBe(1);
  });

  it('allows one guess per user per day', async () => {
    await submitGuess(w.deps, w.user('alice'), 5, 13);
    const again = await submitGuess(w.deps, w.user('alice'), 0, 0);
    expect(again.firstTime).toBe(false);
    expect(again.result.score).toBe(100);
    expect(await w.redis.hGetAll(K.heat(1))).toEqual({ '5,13': '1' });
  });

  it('applies the peek penalty recorded on the server', async () => {
    const clue2 = await peek(w.deps, w.user('bob'));
    expect(clue2.text).toBe('Hospital scrubs');
    const out = await submitGuess(w.deps, w.user('bob'), 5, 13);
    expect(out.result).toMatchObject({ score: 70, peeked: true });
  });

  it('rejects bad cells and anonymous players', async () => {
    expect(await code(submitGuess(w.deps, w.user('alice'), 12, 0))).toBe('bad_cell');
    expect(await code(submitGuess(w.deps, w.user('alice'), '1', 0))).toBe('bad_cell');
    expect(await code(submitGuess(w.deps, { uid: null, username: null, postId: w.post1 }, 1, 1))).toBe('login');
  });

  it('archive plays are unscored and do not touch streaks', async () => {
    await w.nextDay();
    const out = await submitGuess(w.deps, w.user('carol'), 5, 13); // carol opens the old post
    expect(out.result.archive).toBe(true);
    expect(out.stats.streak).toBe(0);
    expect(await w.redis.hLen(K.guesses(1))).toBe(0);
    expect(await w.redis.hGetAll(K.user('t2_carol'))).toEqual({});
  });

  it('builds streaks across consecutive days and resets after a gap', async () => {
    await submitGuess(w.deps, w.user('dan'), 5, 13);
    const p2 = await w.nextDay();
    expect((await submitGuess(w.deps, w.user('dan', p2), 2, 4)).stats.streak).toBe(2);
    await w.nextDay();
    const p4 = await w.nextDay();
    expect((await submitGuess(w.deps, w.user('dan', p4), 0, 0)).stats.streak).toBe(1);
  });

  it('counts dates, not Shades: extra Shades on one date add nothing and missing one doesn’t break it', async () => {
    await submitGuess(w.deps, w.user('eve'), 5, 13); // Dec 8
    const p2 = await w.nextDay(true); // a second Shade on Dec 8
    const out2 = await submitGuess(w.deps, w.user('eve', p2), 2, 4);
    expect(out2.stats).toMatchObject({ streak: 1, bestStreak: 1, played: 2 });
    const p3 = await w.nextDay(); // Dec 9
    expect((await submitGuess(w.deps, w.user('eve', p3), 0, 0)).stats.streak).toBe(2);
    await w.nextDay(true); // a second Dec 9 Shade eve skips: still on a streak
    expect((await getState(w.deps, w.user('eve'))).stats.streak).toBe(2);
  });

  it('saves each Shade’s previous date at rollover, and works it out for Shades saved before that', async () => {
    await w.nextDay(true); // #2, Dec 8 again
    await w.nextDay(); // #3, Dec 9
    await w.nextDay(true); // #4, Dec 9 again
    const prevDates = await Promise.all([1, 2, 3, 4].map((n) => w.redis.hGet(K.day(n), 'prevDate')));
    expect(prevDates).toEqual(['', '', '2026-12-08', '2026-12-08']);
    const expected = { date: '2026-12-09', prev: '2026-12-08' };
    expect(await streakDates(w.redis, 4)).toEqual(expected);
    for (const n of [1, 2, 3, 4]) await w.redis.hDel(K.day(n), ['prevDate']);
    expect(await streakDates(w.redis, 4)).toEqual(expected);
    expect(await streakDates(w.redis, 2)).toEqual({ date: '2026-12-08', prev: '' });
  });

  it('lists each Shade’s stored dates for mods', async () => {
    await w.nextDay(true);
    const rows = await listDaysForMod(w.redis, 2);
    expect(rows.map(({ day, dateISO, prevDate }) => ({ day, dateISO, prevDate }))).toEqual([
      { day: 1, dateISO: '2026-12-08', prevDate: '' },
      { day: 2, dateISO: '2026-12-08', prevDate: '' },
    ]);
    expect(rows.every((r) => r.postId)).toBe(true);
  });

  it('rebuilds a streak saved before streaks counted dates', async () => {
    await submitGuess(w.deps, w.user('fay'), 5, 13); // Dec 8
    const p2 = await w.nextDay(true); // Dec 8 again
    await submitGuess(w.deps, w.user('fay', p2), 2, 4);
    // How the old rule stored it: two Shades on one date made a 2-day streak.
    await w.redis.hDel(K.user('t2_fay'), ['lastPlayedDate']);
    await w.redis.hSet(K.user('t2_fay'), { streak: '2', bestStreak: '2', lastPlayedDay: '2' });
    expect(await getStats(w.redis, 't2_fay', 2, '2026-12')).toMatchObject({ streak: 1, bestStreak: 1, played: 2 });
    expect(await w.redis.hGet(K.user('t2_fay'), 'lastPlayedDate')).toBe('2026-12-08');
    const p3 = await w.nextDay(); // Dec 9
    expect((await submitGuess(w.deps, w.user('fay', p3), 0, 0)).stats.streak).toBe(2);
  });

});

describe('clues and votes', () => {
  let w: Awaited<ReturnType<typeof world>>;
  // Players given clue color 0 on day 1 (the color with the seed's team clues).
  const [a = '', b = '', c = '', d = '', voter = '', v1 = '', v2 = ''] = namesIn(0, 1, 7);
  const idOf = async (name: string) => (await w.redis.hGet(K.userClue(1), `t2_${name}`)) ?? '';
  beforeEach(async () => {
    w = await world();
  });

  it('enforces the clue rules and one clue per user', async () => {
    expect(await code(submitClue(w.deps, w.user(a), 'Bright blue sky'))).toBe('clue_color_word');
    expect(await code(submitClue(w.deps, w.user(a), 'Banana split'))).toBe('ok');
    expect(await code(submitClue(w.deps, w.user(a), 'Another one'))).toBe('already_clued');
  });

  it('pads voting with labeled team clues when fewer than 3 real clues exist, excluding your own', async () => {
    await submitClue(w.deps, w.user(a), 'Banana split');
    const { choices } = await getVoteChoices(w.deps, w.user(a));
    expect(choices.map((x) => x.text).sort()).toEqual(['Ripe banana', 'School bus']);
    expect(choices.every((x) => x.fromTeam)).toBe(true);
  });

  it('drops team clues once 3 real clues exist and caps choices at 6', async () => {
    const names = namesIn(0, 1, 8, 'q');
    for (const [i, name] of names.entries()) await submitClue(w.deps, w.user(name), `Idea ${'abcdefgh'[i]}`);
    const { choices } = await getVoteChoices(w.deps, w.user(names[0] ?? ''));
    expect(choices).toHaveLength(6);
    expect(choices.some((x) => x.fromTeam || x.text === 'Idea a')).toBe(false);
  });

  it('enforces one ballot of up to 2 votes, never for your own clue', async () => {
    await submitClue(w.deps, w.user(a), 'Banana split');
    await submitClue(w.deps, w.user(b), 'Taxi roof');
    const aId = await idOf(a);
    const bId = await idOf(b);
    expect(await code(submitVote(w.deps, w.user(a), [aId]))).toBe('own_clue');
    expect(await code(submitVote(w.deps, w.user(a), [bId, 'team1', 'team2']))).toBe('bad_vote');
    expect(await code(submitVote(w.deps, w.user(a), ['nope']))).toBe('bad_vote');
    expect(await code(submitVote(w.deps, w.user(a), [bId, 'team1']))).toBe('ok');
    expect(await code(submitVote(w.deps, w.user(a), [bId]))).toBe('already_voted');
    expect(await w.redis.zScore(K.clueVotes(1), bId)).toBe(1);
  });

  it('gives each player one of 4 clue colors and only shows clues for that color', async () => {
    const [x = ''] = namesIn(1, 1, 1, 'x');
    const [y = ''] = namesIn(2, 1, 1, 'y');
    await submitGuess(w.deps, w.user(a), 5, 13);
    await submitGuess(w.deps, w.user(x), 5, 13);
    const rec = await getDay(w.redis, 1);
    const cells = clueCells(rec);
    expect(cells).toHaveLength(4);
    expect((await getState(w.deps, w.user(a))).clueTarget).toEqual(cells[0]);
    expect((await getState(w.deps, w.user(x))).clueTarget).toEqual(cells[1]);

    await submitClue(w.deps, w.user(x), 'Taxi roof');
    const xId = await idOf(x);
    // Same color: the clue shows up. Other colors: it doesn't, and a vote for it is refused.
    const [x2 = ''] = namesIn(1, 1, 1, 'xx');
    expect((await getVoteChoices(w.deps, w.user(x2))).choices.map((z) => z.text)).toEqual(['Taxi roof']);
    expect((await getVoteChoices(w.deps, w.user(y))).choices).toEqual([]);
    expect((await getVoteChoices(w.deps, w.user(a))).choices.every((z) => z.fromTeam)).toBe(true);
    expect(await code(submitVote(w.deps, w.user(y), [xId]))).toBe('bad_vote');
    expect(await code(submitVote(w.deps, w.user(x2), [xId]))).toBe('ok');
  });

  it('shows clues with the same words once, ignoring case and punctuation', async () => {
    await submitClue(w.deps, w.user(a), 'Raspberry jam');
    await submitClue(w.deps, w.user(b), 'raspberry  JAM!');
    await submitClue(w.deps, w.user(c), 'Taxi roof');
    await submitClue(w.deps, w.user(d), 'Rubber duck');
    const aId = await idOf(a);
    const { choices } = await getVoteChoices(w.deps, w.user(voter));
    const jam = choices.filter((x) => x.text.toLowerCase().includes('raspberry'));
    expect(jam).toEqual([{ id: aId, text: 'Raspberry jam', fromTeam: false }]);
    expect(choices).toHaveLength(3);
  });

  it('hides a merged clue from every one of its authors and blocks them from voting for it', async () => {
    await submitClue(w.deps, w.user(a), 'Raspberry jam');
    await submitClue(w.deps, w.user(b), 'Raspberry jam');
    const aId = await idOf(a);
    const bChoices = (await getVoteChoices(w.deps, w.user(b))).choices;
    expect(bChoices.some((x) => x.text === 'Raspberry jam')).toBe(false);
    expect(await code(submitVote(w.deps, w.user(b), [aId]))).toBe('own_clue');
  });

  it('counts votes on any copy toward one merged clue', async () => {
    await submitClue(w.deps, w.user(a), 'Raspberry jam');
    await submitClue(w.deps, w.user(b), 'raspberry jam');
    const aId = await idOf(a);
    const bId = await idOf(b);
    // An old ballot that names both copies still counts once.
    expect(await code(submitVote(w.deps, w.user(v1), [aId, bId]))).toBe('ok');
    expect(await code(submitVote(w.deps, w.user(v2), [bId]))).toBe('ok');
    const [top] = await rankClues(w.redis, 1);
    expect(top).toMatchObject({ id: aId, votes: 2, authors: [{ uid: `t2_${a}` }, { uid: `t2_${b}` }] });
    expect(await w.redis.zScore(K.clueVotes(1), aId)).toBe(2);
  });

  it('lists a merged clue once for mods and removes every copy', async () => {
    await submitClue(w.deps, w.user(a), 'Raspberry jam');
    await submitClue(w.deps, w.user(b), 'Raspberry jam!');
    const list = await listCluesForMod(w.redis, 1);
    expect(list).toHaveLength(1);
    expect(list[0]?.label).toBe(`“Raspberry jam” by u/${a}, u/${b} (0 votes)`);
    expect(await removeClue(w.redis, 1, list[0]?.id ?? '')).toBe(true);
    expect(await listCluesForMod(w.redis, 1)).toEqual([]);
  });

  it('closes the clue round on archive days', async () => {
    await w.nextDay();
    expect(await code(submitClue(w.deps, w.user(a), 'Banana split'))).toBe('closed');
    expect((await getVoteChoices(w.deps, w.user(a))).closed).toBe(true);
  });
});

describe('yesterday’s clue stats', () => {
  it('ranks a clue against every clue for its color, team clues included', async () => {
    const w = await world();
    const [a, voter] = namesIn(0, 1, 2);
    await submitClue(w.deps, w.user(a), 'Lemon drop');
    expect(await code(submitVote(w.deps, w.user(voter), ['team1']))).toBe('ok');
    await w.nextDay();
    const stats = await yesterdayClueStats(w.redis, `t2_${a}`, 2);
    expect(stats).toMatchObject({ rank: 2, totalClues: 3 });
  });
});

describe('share', () => {
  it('requires a guess, posts once, and never includes coordinates', async () => {
    const w = await world();
    expect(await code(prepareShare(w.deps, w.user('a')))).toBe('no_guess');
    await submitGuess(w.deps, w.user('a'), 5, 13);
    const s = await prepareShare(w.deps, w.user('a'));
    expect(s.pinnedCommentId).toBe(`t1_${w.post1}`);
    expect(s.text).toBe('Shade #1 🎨 100/100 (1 clue) 🔥1  \n🎯🟫🟫🟫🟫🟫 "old swimming pool"');
    expect(s.text).not.toMatch(/F-14|5,13/);
    expect(await code(prepareShare(w.deps, w.user('a')))).toBe('already_shared');
  });
});

describe('season calendar', () => {
  it('lists only this month’s Shades, oldest first, including two on one date', async () => {
    const { redis } = createFakeRedis();
    const dates = ['2026-11-30', '2026-12-01', '2026-12-03', '2026-12-03'];
    for (const [i, dateISO] of dates.entries()) await redis.hSet(K.day(i + 1), { dateISO });
    expect(await getSeasonDays(redis, 4, '2026-12')).toEqual([
      { day: 2, date: 1 },
      { day: 3, date: 3 },
      { day: 4, date: 3 },
    ]);
    expect(await getSeasonDays(redis, 4, '2027-01')).toEqual([]);
  });
});

describe('beat percent', () => {
  it('compares a score with the other ranked players so far', async () => {
    const w = await world();
    const first = await submitGuess(w.deps, w.user('alice'), 5, 13); // bullseye
    expect(first.result.beat).toBeNull(); // nobody to compare with yet
    const far = await submitGuess(w.deps, w.user('bob'), 11, 29);
    expect(far.result.beat).toBe(0);
    const mid = await submitGuess(w.deps, w.user('carol'), 5, 15);
    expect(mid.result.beat).toBe(50); // above bob, below alice
    expect((await getState(w.deps, w.user('alice'))).me.guess?.beat).toBe(100);
  });
});

describe('leaderboard rows', () => {
  it('marks the viewer in the top 5 and returns their row when they are further down', async () => {
    const w = await world();
    for (let i = 0; i < 6; i++) await submitGuess(w.deps, w.user(`p${i}`), 5, 13 - i); // p0 best
    await submitGuess(w.deps, w.user('last'), 11, 29);
    const best = await getMe(w.deps, w.user('p0'));
    expect(best.seasonTop[0]).toMatchObject({ name: 'p0', me: true });
    expect(best.seasonTop).toHaveLength(5);
    const low = await getMe(w.deps, w.user('last'));
    expect(low.seasonTop.some((r) => r.me)).toBe(false);
    expect(low.seasonRank).toBe(7);
    expect(low.seasonMe).toMatchObject({ name: 'last', me: true });
    expect(low.cluesmithMe).toBeNull();
  });
});

describe('splash', () => {
  it('shows the viewer their score and streak once they have played', async () => {
    const w = await world();
    expect((await getSplash(w.deps, w.user('alice'))).mine).toBeNull();
    await submitGuess(w.deps, w.user('alice'), 5, 13);
    const s = await getSplash(w.deps, w.user('alice'));
    expect(s).toMatchObject({ day: 1, playCount: 1, mode: 'live', mine: { score: 100, streak: 1 } });
    expect((await getSplash(w.deps, { uid: null, username: null, postId: w.post1 })).mine).toBeNull();
  });
});

describe('past shades', () => {
  it('lists earlier days newest first, with the color only for days the viewer played', async () => {
    const w = await world();
    await submitGuess(w.deps, w.user('alice'), 5, 13);
    await w.nextDay();
    await w.nextDay();
    const days = await getHistory(w.deps, w.user('alice'));
    expect(days.map((d) => d.day)).toEqual([2, 1]);
    expect(days[0]?.mine).toBeNull();
    expect(days[1]).toMatchObject({ day: 1, clue: 'Old swimming pool', mine: { score: 100 } });
    expect(days[1]?.mine?.hex).toMatch(/^#[0-9a-f]{6}$/i);
    expect(await getHistory(w.deps, w.user('alice'), 1)).toHaveLength(1);
  });
});

describe('archive days you played', () => {
  it('returns your real result from that day, and the splash shows it', async () => {
    const w = await world();
    await submitGuess(w.deps, w.user('alice'), 5, 13);
    await submitGuess(w.deps, w.user('bob'), 11, 29);
    await w.nextDay();
    const s = await getState(w.deps, w.user('alice'));
    expect(s.mode).toBe('archive');
    expect(s.me.guess).toBeNull();
    expect(s.pastGuess).toMatchObject({ r: 5, c: 13, score: 100, archive: true, beat: 100 });
    expect(s.heatmap?.total).toBe(2);
    expect((await getState(w.deps, w.user('carol'))).pastGuess).toBeNull();
    expect((await getSplash(w.deps, w.user('alice'))).mine).toEqual({ score: 100, streak: 0 });
    expect((await getSplash(w.deps, w.user('carol'))).mine).toBeNull();
  });
});

describe('today board', () => {
  it('ranks only today’s scores and starts fresh each day', async () => {
    const w = await world();
    await submitGuess(w.deps, w.user('alice'), 5, 13);
    await submitGuess(w.deps, w.user('bob'), 11, 29);
    const day1 = await getMe(w.deps, w.user('bob'));
    expect(day1.todayTop.map((r) => r.name)).toEqual(['alice', 'bob']);
    expect(day1.todayRank).toBe(2);
    expect(day1.todayMe).toMatchObject({ name: 'bob', me: true });
    await w.nextDay();
    const day2 = await getMe(w.deps, w.user('bob'));
    expect(day2.todayTop).toEqual([]);
    expect(day2.todayRank).toBeNull();
    expect(day2.seasonTop).toHaveLength(2); // the month keeps counting
  });
});
