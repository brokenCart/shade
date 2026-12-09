/** Short explanations for the game's own words and icons. */
export const TIPS = {
  streak:
    'Your streak: days in a row you’ve played a Shade. Days change at midnight UTC. A second Shade on the same day doesn’t add to it, and missing a day’s Shade starts it over.',
  best: 'Your longest streak so far.',
  rank: 'Your crayon rank, from this month’s guess points: Doodler, Sketcher (250), Painter (750), Colorist (1500), Master (2400). Resets each month.',
  bullseye: 'Bullseyes: times you tapped the exact color.',
  swatch: 'A swatch is a day’s color you scored 80 or more on. They fill your palette, which starts fresh each month.',
  palette: 'Your colors this month. Score 80 or more and that day’s color is added as a swatch.',
  peek: 'You showed clue #2, so your score was multiplied by 0.7.',
  unranked: 'You saw this color in the previous Shade’s clue round, so this score stays off the leaderboard. Your streak still counts.',
  topGuessers: 'Everyone’s total score for this month.',
  topGuessersToday: 'Today’s best guesses. Resets with every new Shade.',
  topClueWriters:
    'This month’s total clue points. A clue picked for a Shade earns the average score of players who guessed from it, up to 100. A clue with under 5 guesses counts as having 5.',
} as const;
