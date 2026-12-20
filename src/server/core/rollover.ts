import { cellKey, gridDistance, pickTarget, seededRandom, type Cell } from '../../shared/grid';
import { clueGroupsFor, MIN_CLUE_GUESSES } from '../../shared/rules';
import { authorUids, clueCells, clueKey, fnv1a, getCurrentDay, getDay, rankClues, SEED_MISSING_CLUE } from './game';
import { K } from './keys';
import { getSeed } from './seed';
import { seasonOf, utcDateISO } from './time';
import type { DayRecord, Deps, RedditOps, RedisLike, StoredClue, StoredGuess } from './types';
import { prevShadeDate, shadeDate } from './users';

export type RolloverSource = 'cron' | 'menu' | 'install';
export type RolloverResult =
  | { status: 'created'; day: number; postId: string }
  | { status: 'exists'; day: number }
  | { status: 'skipped'; day: number; reason: string }
  | { status: 'busy'; day: number };

const LOCK_STALE_MS = 10 * 60_000;
const RECENT_WINDOW = 60;

/** `authorUid` lists every author of a merged clue, comma-separated. `author` is the first one's name. */
type ChosenClue = { text: string; author: string; authorUid: string; id: string };

/**
 * Which of day N−1's clue colors becomes day N's answer: a seeded-random pick among the colors that got
 * player clues, so nobody knows ahead of time whose color it will be. With no player clues, color 0 (which
 * carries the seed's color and team clues).
 */
export async function chooseGroup(redis: RedisLike, day: number, groups: number): Promise<number> {
  if (groups <= 1 || day <= 1) return 0;
  const ranked = await rankClues(redis, day - 1);
  const withClues = [...new Set(ranked.filter((x) => !x.clue.fromTeam && x.group < groups).map((x) => x.group))].sort((a, b) => a - b);
  if (!withClues.length) return 0;
  const rand = seededRandom(fnv1a(`pick:${day}`));
  return withClues[Math.floor(rand() * withClues.length)] ?? 0;
}

/**
 * Pick clue #1 and #2 for day N from day N−1's votes for one clue color, filling gaps from the seed.
 * Team clues compete on votes like player clues; player clues win ties.
 */
export async function chooseClues(redis: RedisLike, day: number, target: Cell, group = 0): Promise<[ChosenClue | null, ChosenClue | null]> {
  const picked: ChosenClue[] = [];
  if (day > 1) {
    for (const x of await rankClues(redis, day - 1)) {
      if (picked.length === 2) break;
      if (x.group !== group) continue;
      // A player clue and a team clue with the same words are kept apart until here.
      if (picked.some((p) => clueKey(p.text) === clueKey(x.clue.text))) continue;
      picked.push({
        text: x.clue.text,
        author: x.authors[0]?.name ?? x.clue.authorName,
        authorUid: x.authors.map((a) => a.uid).join(','),
        id: x.id,
      });
    }
  }
  const seed = await getSeed(redis, day);
  if (seed && seed.target.r === target.r && seed.target.c === target.c) {
    for (const [i, text] of [seed.clue1, seed.clue2].entries()) {
      if (picked.length === 2) break;
      if (text && !picked.some((p) => clueKey(p.text) === clueKey(text))) {
        picked.push({ text, author: '', authorUid: '', id: `seed${i + 1}` });
      }
    }
  }
  return [picked[0] ?? null, picked[1] ?? null];
}

/**
 * Choose day N's clue colors, one per group. Color 0 is seed N+1's target when there is one. The rest are
 * seeded-random: not a recent answer, not near today's answer, and not near each other.
 */
export async function chooseClueTargets(redis: RedisLike, day: number, guessTarget: Cell, groups: number): Promise<Cell[]> {
  const recentRows = await redis.zRange(K.recentTargets, day - RECENT_WINDOW, '+inf', { by: 'score' });
  const recent = new Set(recentRows.map((x) => x.member));
  recent.add(cellKey(guessTarget.r, guessTarget.c));
  const seed = await getSeed(redis, day + 1);
  const cells: Cell[] = seed ? [seed.target] : [];
  for (let salt = 0; cells.length < groups && salt < 400; salt++) {
    const cell = pickTarget(day, recent, guessTarget, 0x5ade + salt * 0x9e37);
    if (cells.some((c) => gridDistance(c, cell) <= 2)) continue;
    cells.push(cell);
    recent.add(cellKey(cell.r, cell.c));
  }
  return cells;
}

/** Credit clue authors for day N's guesses and snapshot its heatmap. Runs once per day. */
export async function finalizeDay(redis: RedisLike, day: number): Promise<boolean> {
  if ((await redis.hSetNX(K.day(day), 'finalized', '1')) !== 1) return false;
  const rec = await getDay(redis, day);
  const season = seasonOf(rec.dateISO ?? '');
  // Each clue earns its average credit per guess that used it, so busy days don't outweigh good clues.
  // Short days count as MIN_CLUE_GUESSES guesses, so one lucky bullseye isn't worth a full 100.
  const clue1 = { credit: 0, guesses: 0 };
  const clue2 = { credit: 0, guesses: 0 };
  for (const raw of Object.values((await redis.hGetAll(K.guesses(day))) ?? {})) {
    let g: StoredGuess;
    try {
      g = JSON.parse(raw) as StoredGuess;
    } catch {
      continue;
    }
    if (g.unranked) continue; // the player had seen the answer, so it says nothing about the clue
    if (g.peek) {
      // Both clues were read: split credit evenly between the two clues.
      clue1.credit += g.score / 2;
      clue2.credit += g.score / 2;
      clue2.guesses++;
    } else {
      clue1.credit += g.score;
    }
    clue1.guesses++;
  }
  // Everyone who wrote a merged clue gets its full points.
  const points = new Map<string, number>();
  const add = (uids: string[], c: { credit: number; guesses: number }) => {
    const n = c.credit / Math.max(c.guesses, MIN_CLUE_GUESSES);
    for (const uid of uids) points.set(uid, (points.get(uid) ?? 0) + n);
  };
  add(authorUids(rec.clue1AuthorUid), clue1);
  add(authorUids(rec.clue2AuthorUid), clue2);
  for (const [uid, pts] of points) {
    if (pts > 0) await redis.zIncrBy(K.lbCluesmith(season), uid, Math.round(pts));
  }
  const heat = (await redis.hGetAll(K.heat(day))) ?? {};
  if (Object.keys(heat).length) await redis.hSet(K.heatFinal(day), heat);
  return true;
}

async function acquireLock(deps: Deps, day: number): Promise<boolean> {
  const { redis } = deps;
  const now = deps.now().getTime();
  const token = `${now}:${Math.random().toString(36).slice(2)}`;
  await redis.set(K.rollover(day), token, { nx: true });
  const held = await redis.get(K.rollover(day));
  if (held === token) return true;
  // Take over a lock left behind by a crashed run.
  const heldAt = Number(held?.split(':')[0]) || 0;
  const rec = await getDay(redis, day);
  if (rec.ready !== '1' && now - heldAt > LOCK_STALE_MS) {
    await redis.set(K.rollover(day), token);
    return (await redis.get(K.rollover(day))) === token;
  }
  return false;
}

/**
 * Create day N = day:current + 1. Idempotent: guarded by `rollover:{N}`, and each step
 * (post, pinned comment) is skipped if a previous partial run already did it.
 */
export async function runRollover(
  deps: Deps,
  reddit: RedditOps,
  opts: { source: RolloverSource; expectedDay?: number }
): Promise<RolloverResult> {
  const { redis } = deps;
  const current = await getCurrentDay(redis);
  const day = current + 1;
  const today = utcDateISO(deps.now());

  if (opts.expectedDay !== undefined && opts.expectedDay !== day) {
    return opts.expectedDay <= current
      ? { status: 'exists', day: opts.expectedDay }
      : { status: 'skipped', day: opts.expectedDay, reason: `next day is #${day}` };
  }
  if (opts.source === 'install' && current >= 1) return { status: 'exists', day: current };
  if (opts.source === 'cron' && current >= 1) {
    const cur = await getDay(redis, current);
    if (cur.dateISO && cur.dateISO >= today) return { status: 'skipped', day: current, reason: 'already rolled today' };
  }
  if (!(await acquireLock(deps, day))) return { status: 'busy', day };

  const prev = day > 1 ? await getDay(redis, day - 1) : null;

  // 1. Guess round for day N = one of yesterday's clue colors + its winning clues.
  const prevCells = prev ? clueCells(prev) : [];
  let guessTarget: Cell;
  let fromGroup = '';
  const group = await chooseGroup(redis, day, prevCells.length);
  const fromPrev = prevCells[group];
  if (fromPrev) {
    guessTarget = fromPrev;
    fromGroup = String(group);
  } else {
    guessTarget = (await getSeed(redis, day))?.target ?? pickTarget(day, new Set(), null, 0x1);
  }
  let [c1, c2] = await chooseClues(redis, day, guessTarget, group);
  if (!c1) {
    // Yesterday's color has no clue at all (it went up before this day had a seed), so use the seed's color.
    const seed = await getSeed(redis, day);
    if (seed) {
      guessTarget = seed.target;
      fromGroup = '';
      [c1, c2] = await chooseClues(redis, day, guessTarget, group);
    }
  }

  // 2. New clue-round colors: fewer on quiet days, so each color gets enough clues to vote on.
  const yesterdayPlayers = day > 1 ? await redis.hLen(K.guesses(day - 1)) : 0;
  const groups = (deps.clueGroupsFor ?? clueGroupsFor)(yesterdayPlayers);
  const clueTargets = await chooseClueTargets(redis, day, guessTarget, groups);

  // 3. Close out yesterday.
  if (day > 1) await finalizeDay(redis, day - 1);

  // 4. Write the day record (safe to repeat).
  const dateISO = (await getDay(redis, day)).dateISO ?? today;
  const fields: Record<string, string> = {
    dateISO,
    // Saved once here so streak reads don't have to walk back past extra Shades on the same date.
    prevDate: await prevShadeDate(redis, day, shadeDate(dateISO, day)),
    guessR: String(guessTarget.r),
    guessC: String(guessTarget.c),
    clue1: c1?.text ?? SEED_MISSING_CLUE,
    clue1Author: c1?.author ?? '',
    clue1AuthorUid: c1?.authorUid ?? '',
    clue1Id: c1?.id ?? '',
    clue2: c2?.text ?? '',
    clue2Author: c2?.author ?? '',
    clue2AuthorUid: c2?.authorUid ?? '',
    clue2Id: c2?.id ?? '',
    clueCells: clueTargets.map((c) => cellKey(c.r, c.c)).join(';'),
    fromGroup,
  };
  await redis.hSet(K.day(day), fields);

  // Team clues for today's vote padding: the seed for tomorrow's guess round (clue color 0).
  const nextSeed = await getSeed(redis, day + 1);
  if (nextSeed) {
    const texts = [nextSeed.clue1, nextSeed.clue2, ...nextSeed.extraClues].filter(Boolean);
    for (const [i, text] of texts.entries()) {
      const team: StoredClue = { text, authorUid: '', authorName: 'Shade team', ts: deps.now().getTime() + i, fromTeam: true };
      await redis.hSetNX(K.clues(day), `team${i + 1}`, JSON.stringify(team));
    }
  }

  // Only answers count as used: the clue colors nobody guessed can come back later.
  await redis.zAdd(K.recentTargets, { member: cellKey(guessTarget.r, guessTarget.c), score: day });

  // 5. Post.
  let rec: DayRecord = await getDay(redis, day);
  let postId = rec.postId;
  if (!postId) {
    ({ postId } = await reddit.createDayPost({ day, clue: fields.clue1 ?? '', dateISO: fields.dateISO ?? today }));
    await redis.hSet(K.day(day), { postId });
    await redis.hSet(K.postDay, { [postId]: String(day) });
  }

  // 6. Pinned results thread.
  rec = await getDay(redis, day);
  if (!rec.pinnedCommentId) {
    const { commentId } = await reddit.createPinnedComment({ postId, day });
    await redis.hSet(K.day(day), { pinnedCommentId: commentId });
  }

  // 7. Go live.
  await redis.hSet(K.day(day), { ready: '1' });
  await redis.set(K.dayCurrent, String(day));
  return { status: 'created', day, postId };
}
