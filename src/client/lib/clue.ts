import type { ClueInfo } from '../../shared/api';

/** "u/ana", or "u/ana and 2 others" when several players wrote the same clue. */
export function byline(clue: ClueInfo): string {
  const n = clue.coAuthors ?? 0;
  return n > 0 ? `u/${clue.author} and ${n} other${n === 1 ? '' : 's'}` : `u/${clue.author}`;
}
