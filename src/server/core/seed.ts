import { cellKey, parseCellLabel, type Cell } from '../../shared/grid';
import { validateClue } from '../../shared/rules';
import { K } from './keys';
import type { RedisLike } from './types';

/** Hand-written content for day N's guess round (see seed/days.json). */
export type SeedDay = {
  target: Cell;
  clue1: string;
  clue2: string;
  extraClues: string[];
  /** "r,c" keys from real Shade-team playtests. */
  testGuesses: string[];
};

type RawSeedDay = {
  day?: unknown;
  target?: unknown;
  clue1?: unknown;
  clue2?: unknown;
  extraClues?: unknown;
  testGuesses?: unknown;
};

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const strList = (v: unknown) => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);

function cleanClue(text: string, where: string): string {
  if (!text) return '';
  const check = validateClue(text);
  if (!check.ok) {
    console.warn(`[seed] ${where}: "${text}" breaks the clue rules (${check.code}); skipped`);
    return '';
  }
  return check.text;
}

/** Parse and validate seed/days.json. Placeholder entries (empty target/clue1) are skipped. */
export function parseSeedFile(json: unknown): Map<number, SeedDay> {
  const out = new Map<number, SeedDay>();
  const days = (json as { days?: unknown } | null)?.days;
  if (!Array.isArray(days)) return out;
  for (const raw of days as RawSeedDay[]) {
    const day = Number(raw.day);
    if (!Number.isInteger(day) || day < 1) continue;
    const target = parseCellLabel(str(raw.target));
    const clue1 = cleanClue(str(raw.clue1), `day ${day} clue1`);
    if (!target || !clue1) continue;
    out.set(day, {
      target,
      clue1,
      clue2: cleanClue(str(raw.clue2), `day ${day} clue2`),
      extraClues: strList(raw.extraClues)
        .map((t, i) => cleanClue(t, `day ${day} extraClues[${i}]`))
        .filter(Boolean),
      testGuesses: strList(raw.testGuesses)
        .map(parseCellLabel)
        .filter((c): c is Cell => c !== null)
        .map((c) => cellKey(c.r, c.c)),
    });
  }
  return out;
}

export async function loadSeedIntoRedis(redis: RedisLike, seeds: Map<number, SeedDay>): Promise<number> {
  for (const [day, s] of seeds) {
    await redis.del(K.seed(day));
    await redis.hSet(K.seed(day), {
      clue1: s.clue1,
      clue2: s.clue2,
      clueR: String(s.target.r),
      clueC: String(s.target.c),
      extra: JSON.stringify(s.extraClues),
      test: JSON.stringify(s.testGuesses),
    });
  }
  await redis.set(K.seedDays, [...seeds.keys()].sort((a, b) => a - b).join(','));
  return seeds.size;
}

/** The seed for day N. Days past the last seeded one start over from the first, so the seed never runs out. */
export async function getSeed(redis: RedisLike, day: number): Promise<SeedDay | null> {
  const days = ((await redis.get(K.seedDays)) ?? '').split(',').filter(Boolean).map(Number);
  const last = days.at(-1);
  if (last === undefined || day <= last) return readSeed(redis, day);
  return readSeed(redis, days[(day - last - 1) % days.length] ?? day);
}

async function readSeed(redis: RedisLike, day: number): Promise<SeedDay | null> {
  const h = await redis.hGetAll(K.seed(day));
  if (!h || !h.clue1 || h.clueR === undefined || h.clueC === undefined) return null;
  return {
    target: { r: Number(h.clueR), c: Number(h.clueC) },
    clue1: h.clue1,
    clue2: h.clue2 ?? '',
    extraClues: safeList(h.extra),
    testGuesses: safeList(h.test),
  };
}

function safeList(v: string | undefined): string[] {
  try {
    const parsed: unknown = JSON.parse(v ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
