import { cellKey, pickTarget, type Cell } from '../../shared/grid';
import { authorUids, clueKey, getCurrentDay, getDay, rankClues, SEED_MISSING_CLUE } from './game';
import { K } from './keys';
import { getSeed } from './seed';
import { seasonOf, utcDateISO } from './time';
import type { DayRecord, Deps, RedditOps, RedisLike, StoredClue, StoredGuess } from './types';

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

/** Pick clue #1 and #2 for day N from day N−1's votes, filling gaps from the seed. */
export async function chooseClues(redis: RedisLike, day: number, target: Cell): Promise<[ChosenClue | null, ChosenClue | null]> {
  const picked: ChosenClue[] = [];
  if (day > 1) {
    for (const x of await rankClues(redis, day - 1)) {
      if (picked.length === 2) break;
      if (x.clue.fromTeam) continue; // team clues come from the seed fallback below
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

/** Choose clueTarget[N]: from seed N+1 if present, else seeded-random avoiding recent and nearby cells. */
export async function chooseClueTarget(redis: RedisLike, day: number, guessTarget: Cell): Promise<Cell> {
  const seed = await getSeed(redis, day + 1);
  if (seed) return seed.target;
  const recentRows = await redis.zRange(K.recentTargets, day - RECENT_WINDOW, '+inf', { by: 'score' });
  const recent = new Set(recentRows.map((x) => x.member));
  recent.add(cellKey(guessTarget.r, guessTarget.c));
  return pickTarget(day, recent, guessTarget);
}

/** Credit clue authors for day N's guesses and snapshot its heatmap. Runs once per day. */
export async function finalizeDay(redis: RedisLike, day: number): Promise<boolean> {
  if ((await redis.hSetNX(K.day(day), 'finalized', '1')) !== 1) return false;
  const rec = await getDay(redis, day);
  const season = seasonOf(rec.dateISO ?? '');
  // Everyone who wrote a merged clue gets its full credit.
  const a1 = authorUids(rec.clue1AuthorUid);
  const a2 = authorUids(rec.clue2AuthorUid);
  const points = new Map<string, number>();
  const add = (uids: string[], n: number) => {
    for (const uid of uids) points.set(uid, (points.get(uid) ?? 0) + n);
  };
  for (const raw of Object.values((await redis.hGetAll(K.guesses(day))) ?? {})) {
    let g: StoredGuess;
    try {
      g = JSON.parse(raw) as StoredGuess;
    } catch {
      continue;
    }
    if (g.peek) {
      // Both clues were read: split credit evenly between the two authors.
      add(a1, g.score / 2);
      add(a2, g.score / 2);
    } else {
      add(a1, g.score);
    }
  }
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

  // 1. Guess round for day N = yesterday's clue target + its winning clues.
  let guessTarget: Cell;
  if (prev?.clueR !== undefined && prev.clueC !== undefined) {
    guessTarget = { r: Number(prev.clueR), c: Number(prev.clueC) };
  } else {
    guessTarget = (await getSeed(redis, day))?.target ?? pickTarget(day, new Set(), null, 0x1);
  }
  const [c1, c2] = await chooseClues(redis, day, guessTarget);

  // 2. New clue-round target.
  const clueTarget = await chooseClueTarget(redis, day, guessTarget);

  // 3. Close out yesterday.
  if (day > 1) await finalizeDay(redis, day - 1);

  // 4. Write the day record (safe to repeat).
  const fields: Record<string, string> = {
    dateISO: (await getDay(redis, day)).dateISO ?? today,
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
    clueR: String(clueTarget.r),
    clueC: String(clueTarget.c),
  };
  await redis.hSet(K.day(day), fields);

  // Team clues for today's vote padding: the seed for tomorrow's guess round.
  const nextSeed = await getSeed(redis, day + 1);
  if (nextSeed) {
    const texts = [nextSeed.clue1, nextSeed.clue2, ...nextSeed.extraClues].filter(Boolean);
    for (const [i, text] of texts.entries()) {
      const team: StoredClue = { text, authorUid: '', authorName: 'Shade team', ts: deps.now().getTime() + i, fromTeam: true };
      await redis.hSetNX(K.clues(day), `team${i + 1}`, JSON.stringify(team));
    }
  }

  await redis.zAdd(
    K.recentTargets,
    { member: cellKey(guessTarget.r, guessTarget.c), score: day },
    { member: cellKey(clueTarget.r, clueTarget.c), score: day }
  );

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

