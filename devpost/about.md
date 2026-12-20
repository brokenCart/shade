## Inspiration

Everyone sees colors, but almost nobody can describe one. Ask three people for "that blue" and you get three different blues. That gap felt like a game.

Daily puzzles like Wordle showed how well one shared puzzle a day works on the internet: everyone gets the same challenge, then compares results. We wanted that ritual, but with a twist that only works on Reddit. **The players write the puzzle.** Every clue you read was written by another redditor the day before, and the community votes on which clue is good enough to become tomorrow's game.

The one rule that makes it fun: **you can't use color words.** No "blue", no "teal", no "bluish". You have to say _denim jacket_ or _swimming pool at noon_ and hope people see what you see.

## What it does

Each day has one secret color on a grid of 360 colors (30 hues × 12 rows from light to dark).

1. **Guess.** Read yesterday's winning clue and tap the color you think it means. You can reveal a second clue, but it costs 30% of your score.
2. **Reveal.** See your score, how far off you were, and a heatmap of where everyone else tapped.
3. **Clue.** You're given one of the day's new colors and write a clue for it, in 1 to 3 words with no color words.
4. **Vote.** Vote on the clues other players wrote for the same color. At midnight UTC, one color's top clue becomes the next day's puzzle.

Around that loop are streaks, a season palette of colors you nailed, daily and monthly leaderboards for guessers and clue writers, crayon ranks (Doodler up to Master), opt-in streak flair, an archive of past days, and a share button that replies with your result under the day's pinned comment.

## How we built it

Shade is a **Devvit Web** app: React 19, Tailwind 4 and Vite on the client, and a Hono server in TypeScript backed by Redis.

**The color grid.** We built the grid in **OKLCH**, a color space designed so equal steps look like equal steps to the eye. Each column is a hue $h = 12° \cdot c$, each row a lightness from $L = 0.90$ down to $0.35$, and chroma peaks in the middle rows. Not every OKLCH color can be shown on a screen, so each cell's chroma is reduced by binary search until it fits in sRGB.

**Scoring.** A guess is scored by its distance from the target in **OKLab**, so "close" means close to a human eye, not close in RGB numbers:

$$
\Delta E = \sqrt{(L_g - L_t)^2 + (a_g - a_t)^2 + (b_g - b_t)^2}
$$

$$
\text{score} = \operatorname{round}\left(100 \cdot \max\left(0,\ 1 - \frac{\Delta E}{0.34}\right)\right)
$$

We tuned the $0.34$ scale so a guess one hue away scores about 91, one row away about 85, and the right hue but 3 or 4 rows off scores 40 to 55. Peeking at clue #2 multiplies the score by $0.7$. The same `grid.ts` runs on the client and the server, so both always agree on every cell.

**The daily rollover.** A cron job at midnight UTC picks tomorrow's answer from today's clue colors, ranks that color's clues by votes, credits the clue writers, saves the final heatmap, and creates the new `Shade #N` post with a pinned comment for scores.

**Fair play.** All scoring and validation happen on the server. Redis `hSetNX` limits each player to one guess, one clue and one ballot per day, write endpoints are rate-limited, and the answer is never sent to a player before they guess (a unit test checks this).

**Feel.** A crayon-box look with a dark mode, the Fredoka font bundled with the app, a canvas grid with a magnifying loupe, and a music-box loop synthesized live with Web Audio, so the app ships no audio files. The feed preview stays tiny so it loads fast, and the whole client is about 94 KB gzipped.

We also built a local preview that runs the real server logic on an in-memory Redis, so we could play through days without deploying. The project has 86 unit tests covering the grid, clue rules, game logic and rollover.

## Challenges we ran into

- **Making the daily loop work with few players.** If yesterday had only a handful of players, splitting them across four clue colors left too few clues to vote on. Now quiet days use two colors instead of four, and 134 days of seed clues, which repeat after the last one, fill in any gaps.
- **Keeping the answer secret.** Since players write clues for the colors that become future answers, some players have already seen tomorrow's color. Each player's clue color comes from a hash of their user ID and the day, so about 1 in 4 players (or 1 in 2 on quiet days) has seen the answer. Those players can still play and keep their streak, but their guess stays off the heatmap, the season leaderboard and the clue writers' points.
- **Fair clue scoring.** Ranking clue writers by total points meant whoever wrote clues on busy days won. We switched to average score per guess, counting at least 5 guesses, so a clue earns up to 100 points a day however many people played.
- **A rollover that never runs twice.** A cron job, an install trigger and a mod button can all start the next day. A per-day lock plus a check before every step (post made? comment made?) means a double run or a retry after a crash never posts twice.
- **Clue rules people can't dodge.** Banning "blue" is easy. Banning "bluish", "blueish", "blues" and "colour" took a longer list. Profanity is matched as whole words only, so innocent words that happen to contain a bad one still get through.
- **Audio on phones.** iPhones only allow sound that starts inside a tap, and a paused timer could later burst out a pile of queued notes. We start the music on the first tap and skip any notes that were missed.

## Accomplishments that we're proud of

- A puzzle that is new every day and written entirely by the community.
- Scoring that matches how people actually see color, thanks to OKLab.
- A complete game, not a prototype: tutorial, archive, leaderboards, ranks, flair, sharing, mod tools, and screens for every error and empty state.

## What we learned

- **Perceptual color spaces matter.** In RGB, two colors can be numerically close and look completely different. OKLab made the scores feel fair.
- **Designing for an audience of any size.** A community game has to be fun with 5 players and with 5,000. Most of our rules (two clue colors on quiet days, the minimum of 5 guesses per clue, seed clues) exist for the small case.
- **Server-authoritative design on Devvit.** Using the Devvit context for identity, Redis for per-day locks, and the scheduler for the rollover gave us a game that is hard to cheat without any extra infrastructure.

## What's next for Shade

- Themed weeks, like only clues from food, or only from movies.
- A season recap that shows your palette as a poster.
- Letting subreddits run their own Shade with their own seed clues.
