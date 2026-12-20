import { describe, expect, it } from 'vitest';
import seedJson from '../../../seed/days.json';
import { cellKey, gridDistance } from '../../shared/grid';
import { createFakeRedis } from '../test/fakeRedis';
import { clueKey } from './game';
import { getSeed, loadSeedIntoRedis, parseSeedFile } from './seed';

const bundled = [...parseSeedFile(seedJson).values()];

describe('seed/days.json', () => {
  it('has every day from 1 up, with no clue dropped for breaking the rules', () => {
    expect(seedJson.days.map((d) => d.day)).toEqual(seedJson.days.map((_, i) => i + 1));
    expect(bundled.map((s) => [s.clue1, s.clue2, ...s.extraClues])).toEqual(seedJson.days.map((d) => [d.clue1, d.clue2, ...d.extraClues]));
  });

  it('never repeats a color or a clue before it starts over', () => {
    const targets = bundled.map((s) => cellKey(s.target.r, s.target.c));
    expect(new Set(targets).size).toBe(targets.length);
    const clues = bundled.flatMap((s) => [s.clue1, s.clue2, ...s.extraClues]).map(clueKey);
    expect(clues.filter((c, i) => clues.indexOf(c) !== i)).toEqual([]);
  });

  it('keeps consecutive days apart, including the last day and the first', () => {
    for (const [i, s] of bundled.entries()) {
      const next = bundled[(i + 1) % bundled.length];
      if (next) expect(gridDistance(s.target, next.target), `day ${i + 1}`).toBeGreaterThan(2);
    }
  });
});

describe('getSeed', () => {
  const day = (n: number, target: string, clue1: string) => ({ day: n, target, clue1 });

  it('cycles past the last day, skipping days without a seed', async () => {
    const { redis } = createFakeRedis();
    await loadSeedIntoRedis(redis, parseSeedFile({ days: [day(1, 'A-1', 'One'), day(2, '', ''), day(3, 'C-3', 'Three')] }));
    const clues: Array<string | undefined> = [];
    for (let d = 1; d <= 7; d++) clues.push((await getSeed(redis, d))?.clue1);
    expect(clues).toEqual(['One', undefined, 'Three', 'One', 'Three', 'One', 'Three']);
  });

  it('has nothing when no seed was loaded', async () => {
    expect(await getSeed(createFakeRedis().redis, 5)).toBeNull();
  });
});
