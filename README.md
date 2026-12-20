# Shade

A daily color-clue game for Reddit, built on Devvit Web for the Game of the Day Hackathon 2026.

Each day has one secret color on a 30 × 12 OKLCH grid. You read the clue a player wrote yesterday and tap the color you think it means. Then you get one of the day's new colors to clue (four, or two on quiet days), without using color words, and vote on clues other players wrote for the same color. One color's top clue becomes tomorrow's puzzle.

- **Devpost:** https://devpost.com/software/shade-v13ohf
- **Play:** https://www.reddit.com/r/shade_daily_dev/
- **Demo video (1:17):** https://youtu.be/BHu90rDuunQ

[![Watch the Shade demo video](devpost/youtube-thumbnail.png)](https://youtu.be/BHu90rDuunQ)

## Quick start

```bash
npm install
npm test               # unit tests: grid, rules, game logic, rollover
npm run preview:local  # http://localhost:5174/game.html: real game logic, in-memory Redis
npm run login          # devvit login (once)
npm run dev            # devvit playtest in your test subreddit
```

### Local preview (no Reddit needed)

`npm run preview:local` serves the client with Vite and answers `/api/*` with the server logic in `src/server/core`, backed by an in-memory Redis. It starts with two days of fixture data, so day 1 is already an archive.

- `/game.html`: today (day 2)
- `/game.html?day=1`: archive mode
- `/game.html?as=alice`: play as another user
- `/splash.html`: the feed preview

The fixture clues live only in `tools/preview/vite.preview.config.ts`. They are not the game's seed content.

## Before you playtest: write the seed

`seed/days.json` holds 134 days of content. After the last day it starts over from the first, so the seed never runs out. Each entry is one day's guess round:

```json
{ "day": 1, "target": "F-14", "clue1": "...", "clue2": "...", "extraClues": [], "testGuesses": [] }
```

- `target`: a cell label. Rows A to L go from light to dark. Columns 1 to 30 go through hue 0° to 348°. The preview and the in-game selection label both show each cell's label.
- `clue1` and `clue2` must follow the player rules. Clues that break them are skipped, with a warning in the logs.
- `extraClues` (optional): more team clues for the same target, used to fill out voting the day before.
- `testGuesses` (optional): cells from real Shade team playtests. They show as a labeled dashed layer until the day has 5 real guesses.

Empty entries are ignored. A day whose entry is empty and that has no player clues shows the clue "Seed missing". The seed is imported into Redis on install, on every upgrade, and by the mod action **Shade: reload seed**.

## How it works

| Piece                                            | Where                                 |
| ------------------------------------------------ | ------------------------------------- |
| Grid, OKLab scoring (scale 0.34), target picker  | `src/shared/grid.ts`                  |
| Clue rules, banned color words, profanity filter | `src/shared/rules.ts`                 |
| Share text                                       | `src/shared/share.ts`                 |
| Guess, peek, clue, vote, streak, leaderboards    | `src/server/core/game.ts`, `users.ts` |
| Daily rollover                                   | `src/server/core/rollover.ts`         |
| API routes, triggers, scheduler, mod menu, forms | `src/server/routes/`                  |
| Journeys telemetry                               | `src/server/core/journeys.ts`         |
| Canvas grid, loupe, screens                      | `src/client/`                         |

**Scoring.** `score = round(100 × max(0, 1 − ΔE / 0.34))`, where ΔE is the OKLab distance. Across the grid, a guess one hue away scores about 91 and one row away about 85. The right hue 3 or 4 rows off scores 40 to 55. Showing clue #2 multiplies the score by 0.7. A score of 80 or more adds the color to your season palette.

**Crayon ranks.** Your monthly guess points give you a title: Doodler, Sketcher (250), Painter (750), Colorist (1500) and Master (2400). It's shown on the home screen and resets with the month.

**Streak flair** is opt-in. A player can turn on user flair such as "🔥12 · Colorist" from the home screen. The app sets it as the subreddit's app account and refreshes it after each guess. Nobody's flair changes unless they turned it on, and turning it off removes it.

**Rollover** runs from the cron job (`0 0 * * *` UTC), the install trigger, or the mod menu:

1. Picks the answer from yesterday's clue colors: a seeded random pick among the colors that got player clues, or color 0 if none did.
2. Ranks that color's clues by votes, and the top two become clue #1 and #2. Team clues compete on votes too. On a tie, player clues beat team clues and earlier submissions win. Any gap is filled from the seed. If the color has no clue at all, the answer is the seed's color instead.
3. Picks new clue colors: four, or two when fewer than 30 players guessed yesterday, so each color still gets enough clues to vote on. Color 0 is the next day's seed target, and it also gets the seed's team clues for voting. The others are seeded random cells that weren't an answer in the last 60 days and are more than 2 cells from today's answer and from each other.
4. Gives clue authors their points on the cluesmith board. Each guess credits its score to clue #1, or half to each clue when the player showed clue #2. A clue's points are its average credit per guess, counting at least 5 guesses, so a clue earns up to 100 a day (clue #2 up to 50) however busy the day was. It also saves the final heatmap.
5. Creates the `Shade #N` post and a distinguished, stickied app comment for score replies.

**Clue colors.** Each player's color comes from a hash of their user ID and the day, so it's the same on every visit. Players only see and vote on clues for their own color. Identical clues for the same color (ignoring case, punctuation and spacing) merge into one entry that sums their votes and credits every author.

A player who guessed yesterday and was given the color that became today's answer has already seen it. They can still play, and their streak and palette count, but their score stays off the heatmap, the season board and the clue authors' credit. The guess screen tells them before they guess.

A `rollover:{N}` lock and a check before each step (post made? comment made?) stop a double run or a retry after a crash from posting twice. Unit tests cover this.

**Server checks.** All scoring and validation run on the server. User identity comes only from the Devvit context. `hSetNX` limits each user to one guess, one clue and one ballot per day. Write endpoints are rate-limited per user. No response contains the guess target before that player has guessed, and a unit test checks this.

**Sharing** follows Reddit's _Commenting Game Scores_ guidance. The done screen has a **Share result** button that shows the exact text first. The client asks for permission with `canRunAsUser`, then the server posts the text with `runAs: 'USER'` as a reply to the pinned comment. Nothing is posted unless the player taps the button.

### Moderator menu (subreddit ⋯ menu)

- **Shade: run rollover now**: asks you to confirm the day number. Submitting the same number again does nothing.
- **Shade: remove a clue**: removes a player clue and its votes from today's round.
- **Shade: reload seed**: imports `seed/days.json` again.
- **Shade: today's funnel**: shows today's Redis funnel counts (splash, guess, clue, vote, share).
- **Shade: list Shades**: shows each Shade's stored date, the previous date its streaks count from (`prevDate`), and when its post went up. It also writes the list to the app log.
- **Shade: delete latest Shade**: shows the latest Shade's number and clue, then deletes only that one: its post, pinned comment, clues and votes. Its guesses come back out of scores, streaks and palettes. The Shade before it is live again until **run rollover now** (or the midnight cron) creates the deleted day again.
- **Shade: delete all posts and reset**: asks you to type `reset`, then deletes every Shade post, its pinned comment, and all game data: scores, streaks, palettes, boards, clues and votes. The seed stays. Afterwards, **run rollover now** (or the midnight cron) creates Shade #1. Players' own share replies stay under the deleted posts, since the app can only delete what it posted. If something can't be deleted, the reset still finishes and tells you how many to remove by hand.

## Redis keys

The spec's keys, plus these:

| Key                   | Type   | Contents                                 |
| --------------------- | ------ | ---------------------------------------- |
| `postDay`             | hash   | postId to day                            |
| `peeks:{N}`           | hash   | users who showed clue #2 before guessing |
| `shares:{N}`          | hash   | one share per user per day               |
| `heatFinal:{N}`       | hash   | final heatmap                            |
| `names`               | hash   | uid to username, for the boards          |
| `clueSeq`             | string | clue ID counter                          |
| `rate:{uid}:{minute}` | string | rate limiting                            |
| `funnel:{N}`          | hash   | funnel counts                            |

The `day:{N}` hash also has `clueCells` (the day's clue colors as `r,c;r,c;…`) and `fromGroup` (which of yesterday's colors became the answer). Each clue in `clues:{N}` stores its color index as `group`, and each guess in `guesses:{N}` stores `unranked`.

Only strings, hashes, sorted sets and counters are used.

## Notes and differences from the spec

- **Journeys** use `@devvit/analytics` (`permissions.journeys: true`):
  - A journey starts when a player opens today's game from Play.
  - Locking in a guess completes it, with the score and `streak:N` attached.
  - Clue, vote and share are recorded as interactions.

  Reddit only records these events for allowlisted apps and rejects them from playtest versions, as the logs show. The Redis `funnel:{N}` counts are kept either way.

- **Posting as the user during playtest:** Devvit posts `runAs: 'USER'` comments from the app account unless the person tapping is the app owner. Once the app is approved, comments post as each player.
- **Look:** a crayon-box theme. Light mode is cream construction paper and dark mode is the same crayons on night paper. The font is Fredoka (SIL Open Font License, `src/client/fonts/OFL.txt`), bundled with the app so it makes no external requests.
- **Music:** a music-box loop synthesized with Web Audio in `src/client/lib/music.ts`, so there are no audio files. It starts on the first tap, pauses while the post is hidden, and the speaker button in the header mutes it (remembered per device).

## Submission checklist

- [x] The install trigger creates Shade #1 and its pinned comment. One player can play it alone using the labeled seed and team content.
- [x] The rollover menu action creates the next day from the top clue. Submitting the same day again does nothing (unit-tested).
- [x] One guess, clue and ballot per user per day, enforced on the server.
- [x] The hidden target is never sent before the guess (unit-tested).
- [x] Streaks count dates, not Shades: extra Shades on one date add nothing, and dates with no Shade don't break a streak. Archive plays aren't scored and don't change streaks.
- [x] Sharing only replies to the pinned comment, as the user, when they tap Share.
- [x] Banned color words, the profanity filter and mod clue removal.
- [x] Screens for loading, already played, archive, network error with retry, rejected clue, no clues yet, rollover soon, and logged out.
- [x] Journeys wired, with the Redis funnel counts as a fallback.
- [x] Client JS and CSS total about 94 KB gzipped, plus a 30 KB font file.
- [x] Write `seed/days.json` (134 days, then it repeats).
- [x] Playtested in r/shade_daily_dev: install created Shade #1 with its pinned comment, the mod rollover created #2 (a repeat did nothing), and share replied to the pinned comment.
- [x] Measure time to interactive on a real phone: 1 to 3 seconds, usually around 1.5 to 2.
- [x] Devpost: demo video ([YouTube](https://youtu.be/BHu90rDuunQ)), thumbnail and screenshots (`devpost/`).
- [x] Devpost: app listing link and public demo post link.
