// Shade color grid: OKLCH generation, sRGB gamut clamping, OKLab distance and scoring.
// Imported by both client and server so they always agree on every cell's color.

export const COLS = 30;
export const ROWS = 12;
export const HUE_STEP = 360 / COLS; // 12°
export const L_TOP = 0.9;
export const L_BOTTOM = 0.35;

/** ΔE (OKLab) at which a guess scores 0. Tuned so a neighbouring cell scores ~85–90. */
export const SCORE_SCALE = 0.34;
/** Multiplier applied when the player peeked at clue #2. */
export const PEEK_MULTIPLIER = 0.7;
/** Minimum score that drops the target swatch into the season palette. */
export const PALETTE_THRESHOLD = 80;

export type Lab = { L: number; a: number; b: number };
export type Cell = { r: number; c: number };
export type GridCell = Cell & { lab: Lab; hex: string; chroma: number; hue: number };

/** Desired chroma per row, before gamut clamping. Peaks in the middle rows. */
export function rowChroma(r: number): number {
  const t = r / (ROWS - 1); // 0 = top (light), 1 = bottom (dark)
  return 0.11 + 0.09 * Math.sin(Math.PI * Math.min(1, t * 1.15));
}

export function rowLightness(r: number): number {
  return L_TOP + (L_BOTTOM - L_TOP) * (r / (ROWS - 1));
}

export function oklchToOklab(L: number, C: number, hDeg: number): Lab {
  const h = (hDeg * Math.PI) / 180;
  return { L, a: C * Math.cos(h), b: C * Math.sin(h) };
}

/** OKLab → linear sRGB (Björn Ottosson's reference matrices). */
export function oklabToLinearSrgb({ L, a, b }: Lab): [number, number, number] {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3;
  const m = m_ ** 3;
  const s = s_ ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const EPS = 1e-6;

export function inGamut(lab: Lab): boolean {
  return oklabToLinearSrgb(lab).every((v) => v >= -EPS && v <= 1 + EPS);
}

/** Largest chroma ≤ C that fits in sRGB for the given L and hue (binary search). */
export function clampChroma(L: number, C: number, hDeg: number): number {
  if (inGamut(oklchToOklab(L, C, hDeg))) return C;
  let lo = 0;
  let hi = C;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (inGamut(oklchToOklab(L, mid, hDeg))) lo = mid;
    else hi = mid;
  }
  return lo;
}

function encodeSrgb(x: number): number {
  const v = Math.min(1, Math.max(0, x));
  return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
}

export function labToHex(lab: Lab): string {
  return (
    '#' +
    oklabToLinearSrgb(lab)
      .map((x) =>
        Math.round(encodeSrgb(x) * 255)
          .toString(16)
          .padStart(2, '0')
      )
      .join('')
  );
}

function buildGrid(): GridCell[] {
  const cells: GridCell[] = [];
  for (let r = 0; r < ROWS; r++) {
    const L = rowLightness(r);
    for (let c = 0; c < COLS; c++) {
      const hue = c * HUE_STEP;
      const chroma = clampChroma(L, rowChroma(r), hue);
      const lab = oklchToOklab(L, chroma, hue);
      cells.push({ r, c, lab, hex: labToHex(lab), chroma, hue });
    }
  }
  return cells;
}

/** Row-major: GRID[r * COLS + c]. Computed once per process. */
export const GRID: readonly GridCell[] = buildGrid();

export function isValidCell(r: unknown, c: unknown): boolean {
  return (
    Number.isInteger(r) &&
    Number.isInteger(c) &&
    (r as number) >= 0 &&
    (r as number) < ROWS &&
    (c as number) >= 0 &&
    (c as number) < COLS
  );
}

export function cellAt(r: number, c: number): GridCell {
  const cell = GRID[r * COLS + c];
  if (!cell) throw new RangeError(`cell out of range: ${r},${c}`);
  return cell;
}

export function deltaE(x: Lab, y: Lab): number {
  return Math.hypot(x.L - y.L, x.a - y.a, x.b - y.b);
}

/** Base score 0–100 from OKLab distance. */
export function scoreGuess(guess: Cell, target: Cell): number {
  const d = deltaE(cellAt(guess.r, guess.c).lab, cellAt(target.r, target.c).lab);
  return Math.round(100 * Math.max(0, 1 - d / SCORE_SCALE));
}

/** Final score after the optional peek penalty. */
export function finalScore(guess: Cell, target: Cell, peeked: boolean): number {
  const base = scoreGuess(guess, target);
  return peeked ? Math.round(base * PEEK_MULTIPLIER) : base;
}

export function isBullseye(guess: Cell, target: Cell): boolean {
  return guess.r === target.r && guess.c === target.c;
}

/** Human label for a cell, e.g. "F-14" (row letter A–L, column 1–30). */
export function cellLabel(r: number, c: number): string {
  return `${String.fromCharCode(65 + r)}-${c + 1}`;
}

/** Inverse of cellLabel: "F-14" → { r: 5, c: 13 }. */
export function parseCellLabel(label: string): Cell | null {
  const m = /^\s*([A-La-l])\s*-?\s*(\d{1,2})\s*$/.exec(label);
  if (!m || !m[1] || !m[2]) return null;
  const r = m[1].toUpperCase().charCodeAt(0) - 65;
  const c = Number(m[2]) - 1;
  return isValidCell(r, c) ? { r, c } : null;
}

export function cellKey(r: number, c: number): string {
  return `${r},${c}`;
}

export function parseCellKey(key: string): Cell | null {
  const [rs, cs] = key.split(',');
  const r = Number(rs);
  const c = Number(cs);
  return isValidCell(r, c) ? { r, c } : null;
}

/** Chebyshev distance in grid steps, with hue wrapping around. */
export function gridDistance(x: Cell, y: Cell): number {
  const dc = Math.abs(x.c - y.c);
  return Math.max(Math.abs(x.r - y.r), Math.min(dc, COLS - dc));
}

/** Deterministic 32-bit PRNG (mulberry32). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Pick a target cell for `day`, avoiding any cell in `recent` and anything within
 * 2 steps of `avoidNear`. Deterministic for a given input.
 */
export function pickTarget(day: number, recent: ReadonlySet<string>, avoidNear: Cell | null, salt = 0x5ade): Cell {
  const rand = seededRandom(day * 2654435761 + salt);
  for (let attempt = 0; attempt < 500; attempt++) {
    const cell = { r: Math.floor(rand() * ROWS), c: Math.floor(rand() * COLS) };
    if (recent.has(cellKey(cell.r, cell.c))) continue;
    if (avoidNear && gridDistance(cell, avoidNear) <= 2) continue;
    return cell;
  }
  // Grid is nearly exhausted by constraints; fall back to the first free cell.
  for (const g of GRID) {
    if (!recent.has(cellKey(g.r, g.c)) && (!avoidNear || gridDistance(g, avoidNear) > 2)) return { r: g.r, c: g.c };
  }
  return { r: 0, c: 0 };
}
