/** Short explanations for the game's own words and icons. */
export const TIPS = {
  streak: 'Your streak: days in a row you’ve played. Skip a day and it starts over.',
  best: 'Your longest streak so far.',
  bullseye: 'Bullseyes: times you tapped the exact color.',
  swatch: 'A swatch is a day’s color you scored 80 or more on. They fill your palette, which starts fresh each month.',
  palette: 'Your colors this month. Score 80 or more and that day’s color is added as a swatch.',
  peek: 'You showed clue #2, so your score was multiplied by 0.7.',
  unranked: 'You saw this color in yesterday’s clue round, so this score stays off the leaderboard. Your streak still counts.',
  topGuessers: 'Everyone’s total score for this month.',
  topClueWriters: 'When players guess from your clue, their scores count as points for you.',
} as const;
