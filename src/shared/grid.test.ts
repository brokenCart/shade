import { describe, expect, it } from 'vitest';
import {
  COLS,
  GRID,
  ROWS,
  cellAt,
  cellLabel,
  clampChroma,
  finalScore,
  gridDistance,
  inGamut,
  isValidCell,
  oklchToOklab,
  pickTarget,
  scoreGuess,
} from './grid';

describe('grid generation', () => {
  it('has 30×12 cells in row-major order', () => {
    expect(GRID).toHaveLength(ROWS * COLS);
    expect(cellAt(3, 7)).toMatchObject({ r: 3, c: 7 });
  });

  it('keeps every cell inside the sRGB gamut', () => {
    for (const cell of GRID) expect(inGamut(cell.lab)).toBe(true);
  });

  it('produces valid hex strings', () => {
    for (const cell of GRID) expect(cell.hex).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('is deterministic', async () => {
    const again = await import('./grid?again');
    expect(again.GRID.map((g) => g.hex)).toEqual(GRID.map((g) => g.hex));
  });

  it('gets lighter towards the top', () => {
    for (let r = 1; r < ROWS; r++) expect(cellAt(r - 1, 0).lab.L).toBeGreaterThan(cellAt(r, 0).lab.L);
  });
});

describe('clampChroma', () => {
  it('leaves in-gamut chroma alone', () => {
    expect(clampChroma(0.6, 0.05, 120)).toBe(0.05);
  });

  it('reduces out-of-gamut chroma to the boundary', () => {
    const c = clampChroma(0.9, 0.4, 264); // light blue cannot be that vivid
    expect(c).toBeLessThan(0.4);
    expect(inGamut(oklchToOklab(0.9, c, 264))).toBe(true);
    expect(inGamut(oklchToOklab(0.9, c + 0.01, 264))).toBe(false);
  });
});

describe('scoring curve', () => {
  const avg = (pairs: [number, number, number, number][]) =>
    pairs.reduce((s, [r, c, r2, c2]) => s + scoreGuess({ r, c }, { r: r2, c: c2 }), 0) / pairs.length;

  const all = (dr: number, dc: number) => {
    const out: [number, number, number, number][] = [];
    for (let r = 0; r + dr < ROWS; r++) for (let c = 0; c < COLS; c++) out.push([r, c, r + dr, (c + dc) % COLS]);
    return out;
  };

  it('gives 100 for an exact hit', () => {
    expect(scoreGuess({ r: 4, c: 9 }, { r: 4, c: 9 })).toBe(100);
  });

  it('scores neighbouring cells around 85–90', () => {
    expect(avg(all(0, 1))).toBeGreaterThanOrEqual(84);
    expect(avg(all(1, 0))).toBeGreaterThanOrEqual(82);
    expect(avg(all(0, 1))).toBeLessThanOrEqual(93);
  });

  it('scores the right hue but wrong row (3–4 rows off) around 40–60', () => {
    const s = (avg(all(3, 0)) + avg(all(4, 0))) / 2;
    expect(s).toBeGreaterThanOrEqual(40);
    expect(s).toBeLessThanOrEqual(60);
  });

  it('never goes below 0', () => {
    expect(scoreGuess({ r: 0, c: 0 }, { r: 11, c: 15 })).toBe(0);
  });

  it('applies the peek multiplier', () => {
    const base = scoreGuess({ r: 5, c: 5 }, { r: 5, c: 6 });
    expect(finalScore({ r: 5, c: 5 }, { r: 5, c: 6 }, true)).toBe(Math.round(base * 0.7));
  });
});

describe('helpers', () => {
  it('labels cells as letter-number', () => {
    expect(cellLabel(0, 0)).toBe('A-1');
    expect(cellLabel(5, 13)).toBe('F-14');
  });

  it('validates cells', () => {
    expect(isValidCell(0, 0)).toBe(true);
    expect(isValidCell(12, 0)).toBe(false);
    expect(isValidCell(1.5, 0)).toBe(false);
    expect(isValidCell('1', 0)).toBe(false);
  });

  it('wraps hue in grid distance', () => {
    expect(gridDistance({ r: 0, c: 0 }, { r: 0, c: 29 })).toBe(1);
  });

  it('picks targets deterministically, avoiding recent cells and yesterday', () => {
    const yesterday = { r: 5, c: 5 };
    const recent = new Set(['1,1', '2,2']);
    const a = pickTarget(42, recent, yesterday);
    expect(pickTarget(42, recent, yesterday)).toEqual(a);
    expect(recent.has(`${a.r},${a.c}`)).toBe(false);
    for (let d = 1; d < 200; d++) expect(gridDistance(pickTarget(d, recent, yesterday), yesterday)).toBeGreaterThan(2);
  });
});
