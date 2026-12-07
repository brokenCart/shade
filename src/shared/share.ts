// Share text, built in one place so the client can preview exactly what gets posted.

export type ShareInput = {
  day: number;
  score: number;
  peeked: boolean;
  bullseye: boolean;
  streak: number;
  clue: string;
};

/** 5-segment bar in 20-point steps, prefixed with 🎯 on a bullseye. */
export function scoreBar(score: number, bullseye: boolean): string {
  const filled = Math.max(0, Math.min(5, Math.floor(score / 20)));
  return (bullseye ? '🎯' : '') + '🟫'.repeat(filled) + '⬜'.repeat(5 - filled);
}

/** Lines of the share text (no target coordinates, ever). */
export function shareLines({ day, score, peeked, bullseye, streak, clue }: ShareInput): [string, string] {
  const clues = peeked ? '2 clues' : '1 clue';
  const flame = streak > 0 ? ` 🔥${streak}` : '';
  return [`Shade #${day} 🎨 ${score}/100 (${clues})${flame}`, `${scoreBar(score, bullseye)} "${clue.toLowerCase()}"`];
}

/** Reddit markdown: two trailing spaces force a line break. */
export function shareMarkdown(input: ShareInput): string {
  const [a, b] = shareLines(input);
  return `${a}  \n${b}`;
}
