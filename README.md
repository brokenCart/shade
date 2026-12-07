# Shade

A daily color-clue game for Reddit, built on Devvit Web for the Game of the Day Hackathon 2026.

Each day has one secret color on a 30 × 12 OKLCH grid. You read yesterday's best player-written clue and tap the color you think it means. Then you write a clue for a brand-new color (no color words allowed) and vote on other players' clues. The top clue becomes tomorrow's puzzle.

## Quick start

```bash
npm install
npm test               # unit tests: grid, rules, game logic, rollover
npm run preview:local  # http://localhost:5174/game.html: real game logic, in-memory Redis
npm run login          # devvit login (once)
npm run dev            # devvit playtest in your test subreddit
```

### Local preview (no Reddit needed)

`npm run preview:local` serves the client with Vite and answers `/api/*` with the **real** server logic (`src/server/core`) over an in-memory Redis. It boots with two days of fixture data, so day 1 is already an archive.

- `/game.html`: today (day 2)
- `/game.html?day=1`: archive / practice mode
- `/game.html?as=alice`: play as another user
- `/splash.html`: the feed preview

The fixture clues live only in `tools/preview/vite.preview.config.ts`. They are not the game's seed content.

## Before you playtest: write the seed

`seed/days.json` is a **placeholder**. Hand-write 14 days of content in it. Each entry is that day's guess round:

```json
{ "day": 1, "target": "F-14", "clue1": "...", "clue2": "...", "extraClues": [], "testGuesses": [] }
```

- `target`: a cell label. The row letter A–L runs light → dark; the column 1–30 runs through hue 0° → 348°. The preview (or the selection label in the game) shows each cell's label.
- `clue1` / `clue2` must follow the player rules. Anything that breaks them is skipped with a warning in the logs.
- `extraClues` (optional): more team clues for the same target, used to pad voting the day before.
- `testGuesses` (optional): cells from **real** Shade-team playtests. They show as a labeled dashed layer until a day has 5 real guesses.

Empty entries are ignored. A day with no seed and no player clues shows the clue "Seed missing". The seed is imported into Redis on install and on every upgrade, or with the mod action **Shade: reload seed**.

## How it works

| Piece | Where |
|---|---|
| Grid, OKLab scoring (scale 0.34), target picker | `src/shared/grid.ts` |
| Clue rules, banned color words, profanity filter | `src/shared/rules.ts` |
| Share text | `src/shared/share.ts` |
| Guess / peek / clue / vote / streak / leaderboards | `src/server/core/game.ts`, `users.ts` |
| Daily rollover (idempotent, resumable) | `src/server/core/rollover.ts` |
| API routes, triggers, scheduler, mod menu, forms | `src/server/routes/` |
| Journeys telemetry | `src/server/core/journeys.ts` |
| Canvas grid, loupe, screens | `src/client/` |

**Scoring.** `score = round(100 × max(0, 1 − ΔE / 0.34))`, where ΔE is the OKLab distance. Measured over the whole grid: a neighbouring hue scores about 91 and a neighbouring row about 85. The right hue 3–4 rows off scores about 40–55. Peeking at clue #2 multiplies the score by 0.7. A score of 80 or more collects the swatch into your season palette.

**Rollover** (cron `0 0 * * *` UTC, the install trigger, or the mod menu):
1. Ranks yesterday's clues by votes, with player clues ahead of team clues and earlier submissions winning ties. Fills any gap from the seed.
2. Picks the new clue target from the next day's seed. With no seed, it picks a seeded-random cell, never one used in the last 60 days and never within 2 cells of today's target.
3. Credits clue authors on the cluesmith board. Peek guesses split their credit 50/50 between the two authors. It also snapshots the final heatmap.
4. Creates the `Shade #N` post and a distinguished, stickied app comment that score shares reply to.

A `rollover:{N}` lock plus per-step checks (post already made? comment already made?) mean a double-fire or a crash-and-retry never posts twice. The tests cover this.

**Integrity.** All scoring and validation run on the server. User identity comes only from the Devvit context. One guess, clue and ballot per user per day is enforced with `hSetNX`. Write endpoints are rate-limited per user. The guess target is never in any response before that player's guess (tested).

**Sharing** follows Reddit's *Commenting Game Scores* guidance. It's a separate, explicit **Share result** button with a preview of the exact text. The client asks for permission with `canRunAsUser`, then the server posts with `runAs: 'USER'` as a reply to the pinned comment. It's never automatic, never top-level, and never required.

### Moderator menu (subreddit ⋯ menu)

- **Shade: run rollover now**: asks you to confirm the exact day number. Submitting the same number twice does nothing.
- **Shade: remove a clue**: removes a player clue and its votes from today's round.
- **Shade: reload seed**: re-imports `seed/days.json`.
- **Shade: today's funnel**: shows the Redis funnel counts (`splash → guess → clue → vote → share`).

## Redis keys

These are the spec's §5 keys plus a few helpers:

| Key | Type | Contents |
|---|---|---|
| `postDay` | hash | postId → day |
| `peeks:{N}` | hash | who peeked before guessing |
| `shares:{N}` | hash | one share per user per day |
| `heatFinal:{N}` | hash | final heatmap snapshot |
| `names` | hash | uid → username, for the boards |
| `clueSeq` | string | clue ID counter |
| `rate:{uid}:{minute}` | string | rate limiting |
| `funnel:{N}` | hash | funnel counts |

Only strings, hashes, sorted sets and counters are used.

## Notes and deviations from the spec

- **Journeys** are wired through `@devvit/analytics` (`permissions.journeys: true`):
  - The journey starts when a live player opens the game from Play.
  - Locking in a guess ends it as complete, with the score and `streak:N` attached.
  - Clue, vote and share are recorded as interactions.

  Reddit only accepts these events from allowlisted apps, and playtest versions are rejected (the receipts say so in the logs). That's why the Redis `funnel:{N}` fallback always runs.
- **Posting as the user during playtest:** Devvit posts `runAs: 'USER'` comments from the app account unless the app owner is the one tapping. After approval they post as each player.
- **Display font:** a system serif stack (Iowan / Palatino / Georgia), not a downloaded web font. This keeps the app free of external requests and avoids layout shift.
- The Devvit MCP server couldn't run on this machine: its `sharp` install script is blocked by npm's install-scripts policy. Platform APIs were checked against the SDK 0.15.4 type definitions and the docs at developers.reddit.com instead.

## Submission checklist

- [x] The install trigger creates Shade #1 and its pinned comment. It's playable solo with labeled seed/team content.
- [x] The rollover menu action makes the next day from the top clue. Re-submitting the same day does nothing (unit-tested).
- [x] One guess, clue and ballot per user per day, enforced on the server.
- [x] The hidden target never appears before the guess (unit-tested).
- [x] Streak math with skipped days. Archive plays are unscored and leave streaks alone.
- [x] Sharing only replies to the pinned comment, as the user, on an explicit tap.
- [x] Banned color words, the profanity filter and mod clue removal.
- [x] Designed states: loading skeleton, already played, archive, network error with retry, clue rejected, no clues yet, rollover banner, logged out.
- [x] Journeys wired, plus the Redis funnel fallback.
- [x] Client JS + CSS is about 87 KB gzipped.
- [ ] Hand-write `seed/days.json`.
- [x] Playtested in r/shade_daily_dev: install → Shade #1 with pinned comment, mod rollover → #2 (repeat is a no-op), share replies to the pinned comment.
- [ ] Measure load-to-interactive on a real phone.
- [ ] Devpost: app listing link, public demo post link, a 1–2 minute video, screenshots.
