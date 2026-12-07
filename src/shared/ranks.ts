/**
 * Crayon ranks: a title from this month's guess points. A typical day scores 60–90, so Painter takes about
 * ten good days and Master needs nearly every day of the month.
 */
export const CRAYON_RANKS = [
  { title: 'Doodler', min: 0 },
  { title: 'Sketcher', min: 250 },
  { title: 'Painter', min: 750 },
  { title: 'Colorist', min: 1500 },
  { title: 'Master', min: 2400 },
] as const;

export type CrayonRank = {
  title: string;
  /** The next rank up, and how many more points it takes; null at the top. */
  next: { title: string; toGo: number } | null;
};

export function crayonRank(points: number): CrayonRank {
  let i = 0;
  while (i + 1 < CRAYON_RANKS.length && points >= (CRAYON_RANKS[i + 1]?.min ?? Infinity)) i++;
  const up = CRAYON_RANKS[i + 1];
  return {
    title: CRAYON_RANKS[i]?.title ?? 'Doodler',
    next: up ? { title: up.title, toGo: Math.max(1, Math.ceil(up.min - points)) } : null,
  };
}

/** The opt-in subreddit flair: "🔥12 · Colorist", or just the rank while there's no streak. */
export function flairText(streak: number, monthPoints: number): string {
  const title = crayonRank(monthPoints).title;
  return streak > 0 ? `🔥${streak} · ${title}` : `🖍️ ${title}`;
}
