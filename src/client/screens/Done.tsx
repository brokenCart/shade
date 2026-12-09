import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import { canRunAsUser, navigateTo, showToast } from '@devvit/web/client';
import type {
  ClueInfo,
  CluesResponse,
  FlairResponse,
  GuessResult,
  Heatmap,
  HistoryResponse,
  LeaderRow,
  PastShade,
  MeResponse,
  ShareResponse,
  StateResponse,
  UserStats,
} from '../../shared/api';
import { crayonRank } from '../../shared/ranks';
import { shareLines } from '../../shared/share';
import { ErrorCard, Header, HeatLegend, MonthPalette } from '../components/Bits';
import { GridCanvas } from '../components/GridCanvas';
import { Term } from '../components/Term';
import { TIPS } from '../lib/tips';
import { get, post } from '../lib/api';
import { buzz } from '../lib/feel';

type Props = {
  day: number;
  dateISO: string;
  result: GuessResult;
  heat: Heatmap | null;
  clue1: ClueInfo;
  stats: UserStats;
  clued: boolean;
  voted: boolean;
  shared: boolean;
  onWriteClue: () => void;
  onVote: () => void;
  onShared: () => void;
  onRefresh: () => Promise<void>;
};

/**
 * Time left until the next Shade (UTC midnight after this post's day), or null once it has passed.
 * After that, `url` is the new post's link as soon as it's up.
 */
function useNextShade(dateISO: string): { left: string | null; url: string | null } {
  const [y, m, d] = (dateISO || new Date().toISOString()).slice(0, 10).split('-').map(Number);
  const deadline = Date.UTC(y ?? 2026, (m ?? 1) - 1, (d ?? 1) + 1);
  const calc = () => {
    const s = Math.floor((deadline - Date.now()) / 1000);
    if (s <= 0) return null;
    return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`;
  };
  const [left, setLeft] = useState(calc);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const id = window.setInterval(() => setLeft(calc()), 30_000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deadline]);
  // Once it's past midnight, check for the new post every minute until it's up.
  const over = left === null;
  useEffect(() => {
    if (!over || url) return;
    const check = () =>
      get<StateResponse>('state')
        .then((s) => {
          if (s.latestPostUrl) setUrl(s.latestPostUrl);
        })
        .catch(() => undefined);
    void check();
    const id = window.setInterval(() => void check(), 60_000);
    return () => window.clearInterval(id);
  }, [over, url]);
  return { left, url };
}

function Board({
  title,
  tip,
  rank,
  rows,
  mine,
  unit,
  empty,
  control,
}: {
  title: string;
  tip: string;
  rank: number | null;
  rows: LeaderRow[];
  /** The viewer's own row, shown under the top 5 when they're further down. */
  mine: LeaderRow | null;
  unit: string;
  empty: string;
  /** Shown next to the title, e.g. Today / This month tabs. */
  control?: ReactNode;
}) {
  const top = rows.slice(0, 5);
  const below = mine && rank && rank > top.length ? { ...mine, rank } : null;
  const line = (r: LeaderRow, n: number) => (
    <li key={n} className={r.me ? 'board-row me' : 'board-row'}>
      <span className="board-rank" data-rank={n}>
        {n}
      </span>
      <span style={{ flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        u/{r.name}
        {r.me ? ' (you)' : ''}
      </span>
      <span className="muted" style={{ flex: 'none', fontVariantNumeric: 'tabular-nums' }}>
        {r.score} {unit}
      </span>
    </li>
  );
  return (
    <div className="stack" style={{ gap: 6, flex: '1 1 220px', minWidth: 0 }}>
      <div className="spread" style={{ flexWrap: 'wrap', gap: 8 }}>
        <span className="tag">
          <Term tip={tip}>{title}</Term>
          {rank ? ` · you #${rank}` : ''}
        </span>
        {control}
      </div>
      {rows.length === 0 ? (
        <span className="muted" style={{ fontSize: 15 }}>
          {empty}
        </span>
      ) : (
        <ol className="stack" style={{ margin: 0, padding: 0, gap: 4, listStyle: 'none', fontSize: 15 }}>
          {top.map((r, i) => line(r, i + 1))}
          {below && (
            <>
              {below.rank > top.length + 1 && (
                <li className="board-gap" aria-hidden>
                  ⋮
                </li>
              )}
              {line(below, below.rank)}
            </>
          )}
        </ol>
      )}
    </div>
  );
}

/** This month's crayon rank, and how far it is to the next one. */
function RankLine({ points }: { points: number }) {
  const rank = crayonRank(points);
  return (
    <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
      <span className="rank-badge">
        <Term tip={TIPS.rank} bare>
          🖍️ <span className="term-word">{rank.title}</span>
        </Term>
      </span>
      <span className="muted" style={{ fontSize: 14 }}>
        {rank.next ? `${rank.next.toGo} pts to ${rank.next.title}` : 'Top rank this month'}
      </span>
    </div>
  );
}

/** Opt-in subreddit flair showing the streak and crayon rank. Off until the player turns it on. */
function FlairToggle({ flair }: { flair: { on: boolean; text: string } }) {
  const [on, setOn] = useState(flair.on);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toggle = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await post<FlairResponse>('flair', { on: !on });
      setOn(r.on);
      buzz(8);
      showToast({ text: r.on ? `Flair set: ${r.text}` : 'Flair removed', appearance: 'success' });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t change your flair right now.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="spread" style={{ gap: 10 }}>
        <span style={{ fontSize: 15 }}>
          {on ? 'Your flair here: ' : 'Show '}
          <strong>{flair.text}</strong>
          {on ? '. It updates after each guess.' : ' as your flair in this subreddit'}
        </span>
        <button
          className="btn ghost"
          style={{ flex: 'none', width: 'auto', minHeight: 0, padding: '6px 14px', fontSize: 15 }}
          disabled={busy}
          onClick={() => void toggle()}
        >
          {busy ? '…' : on ? 'Turn off' : 'Turn on'}
        </button>
      </div>
      {error && <span className="field-error">{error}</span>}
    </div>
  );
}

type Period = 'today' | 'month';

/** Top guessers, today or for the month: today gives everyone a fresh chance, the month rewards coming back. */
function GuesserBoard({ me }: { me: MeResponse }) {
  const [period, setPeriod] = useState<Period>('today');
  const today = period === 'today';
  const tab = (id: Period, label: string) => (
    <button role="tab" aria-selected={period === id} className="seg-tab" onClick={() => setPeriod(id)}>
      {label}
    </button>
  );
  return (
    <Board
      title="Top guessers"
      tip={today ? TIPS.topGuessersToday : TIPS.topGuessers}
      rank={today ? me.todayRank : me.seasonRank}
      rows={today ? me.todayTop : me.seasonTop}
      mine={today ? me.todayMe : me.seasonMe}
      unit="pts"
      empty={today ? 'No scores yet today.' : 'No scores yet this month.'}
      control={
        <div className="seg" role="tablist" aria-label="Leaderboard period">
          {tab('today', 'Today')}
          {tab('month', 'Month')}
        </div>
      }
    />
  );
}

/** Earlier Shades, newest first. Shows the color only for days you played, so it never spoils a practice round. */
function PastShades({ days }: { days: PastShade[] }) {
  return (
    <div className="card stack">
      <span className="tag">Past Shades</span>
      <div className="past-strip">
        {days.map((d) => (
          <button
            key={d.day}
            className="past-card"
            onClick={() => navigateTo(d.url)}
            aria-label={d.mine ? `Shade #${d.day}, you scored ${d.mine.score}` : `Shade #${d.day}, not played: ${d.clue}`}
          >
            <span className="past-swatch" style={d.mine ? { background: d.mine.hex } : undefined}>
              {d.mine ? '' : '?'}
            </span>
            <strong>#{d.day}</strong>
            <span className="past-sub">{d.mine ? `${d.mine.score}/100` : `“${d.clue}”`}</span>
          </button>
        ))}
      </div>
      <span className="muted" style={{ fontSize: 14 }}>
        Tap one to see how it went, or practice the ones you missed.
      </span>
    </div>
  );
}

/** One of the day's three steps: a checked line when done, otherwise a button to do it (or why it can't be done yet). */
function Step({
  done,
  label,
  todo,
  onClick,
  blue,
  waiting,
}: {
  done: boolean;
  label: string;
  todo?: string;
  onClick?: () => void;
  blue?: boolean;
  /** Shown instead of the button while there's nothing to do yet, with a way to check again. */
  waiting?: { text: string; onRetry: () => void; busy: boolean } | null;
}) {
  return (
    <li className="step" data-done={done}>
      <span className="step-mark" aria-hidden>
        {done ? '✓' : ''}
      </span>
      {!done && waiting ? (
        <span className="spread" style={{ flex: 1, gap: 8 }}>
          <span className="muted">{waiting.text}</span>
          <button
            className="btn quiet"
            style={{ minHeight: 0, padding: 4, flex: 'none' }}
            aria-busy={waiting.busy}
            onClick={waiting.onRetry}
          >
            {waiting.busy ? 'Checking…' : 'Check again'}
          </button>
        </span>
      ) : done || !onClick ? (
        <span>{label}</span>
      ) : (
        <button className={blue ? 'btn blue' : 'btn'} style={{ flex: 1 }} onClick={onClick}>
          {todo}
        </button>
      )}
    </li>
  );
}

export function DoneScreen(p: Props) {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [meError, setMeError] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const next = useNextShade(p.dateISO);
  // How many clues there are to vote on, so the checklist doesn't send players to an empty vote.
  const [voteChoices, setVoteChoices] = useState<number | null>(null);
  const [checkingVotes, setCheckingVotes] = useState(false);
  const countVoteChoices = () =>
    get<CluesResponse>('clues')
      .then((c) => setVoteChoices(c.choices.length))
      .catch(() => setVoteChoices(null)); // unknown: keep the button, the vote screen explains errors
  const checkVotes = () => {
    if (p.voted) return;
    setCheckingVotes(true);
    void countVoteChoices().finally(() => setCheckingVotes(false));
  };
  useEffect(() => {
    if (!p.voted) void countVoteChoices();
  }, [p.voted]);
  const [refreshing, setRefreshing] = useState(false);
  const [replay, setReplay] = useState(0);
  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    buzz(6);
    try {
      await p.onRefresh();
      checkVotes();
    } finally {
      setRefreshing(false);
      setReplay((n) => n + 1); // replay the dots and pin, so it's clear the map was redrawn
    }
  };
  const daysInSeason = (() => {
    const [y, m] = (p.dateISO || new Date().toISOString()).split('-').map(Number);
    return new Date(Date.UTC(y ?? 2026, m ?? 1, 0)).getUTCDate();
  })();
  const preview = shareLines({
    day: p.day,
    score: p.result.score,
    peeked: p.result.peeked,
    bullseye: p.result.bullseye,
    streak: p.stats.streak,
    clue: p.clue1.text,
  });

  const fetchMe = () =>
    get<MeResponse>('me')
      .then((m) => {
        setMe(m);
        setMeError(null);
      })
      .catch((e: Error) => setMeError(e.message));
  useEffect(() => {
    void fetchMe();
  }, []);

  const [history, setHistory] = useState<PastShade[]>([]);
  useEffect(() => {
    get<HistoryResponse>('history')
      .then((h) => setHistory(h.days))
      .catch(() => undefined); // nice to have: leave it out if it fails
  }, []);

  const share = async (e: MouseEvent) => {
    setShareError(null);
    setSharing(true);
    try {
      const ok = await canRunAsUser(e.nativeEvent);
      if (!ok) {
        setShareError('Sharing posts a comment as you, so Reddit needs your OK first.');
        return;
      }
      await post<ShareResponse>('share');
      buzz(12);
      showToast({ text: 'Shared in the results thread', appearance: 'success' });
      p.onShared();
    } catch (err) {
      setShareError(err instanceof Error ? err.message : 'Couldn’t share right now.');
    } finally {
      setSharing(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(preview.join('\n'));
      buzz(8);
      showToast({ text: 'Copied. Paste it anywhere', appearance: 'success' });
    } catch {
      showToast('Couldn’t copy here. Try Share result instead');
    }
  };

  const y = me?.yesterdayClue;

  return (
    <div className="screen">
      <Header day={p.day} streak={p.stats.streak} />

      <div className="card stack">
        <span className="tag">Your Shade #{p.day}</span>
        <ol className="steps">
          <Step done label={`Guessed the color · ${p.result.score}/100`} />
          <Step done={p.clued} label="Wrote a clue for the next Shade" todo="Write a clue" onClick={p.onWriteClue} />
          <Step
            done={p.voted}
            label="Voted on clues"
            todo="Vote on clues"
            onClick={p.onVote}
            blue
            waiting={voteChoices === 0 ? { text: 'No clues to vote on yet', onRetry: checkVotes, busy: checkingVotes } : null}
          />
        </ol>
        {p.clued && p.voted && <strong style={{ fontSize: 17 }}>All done for today. Nice work!</strong>}
        {next.left ? (
          <span className="muted" style={{ fontSize: 15 }}>
            Next Shade in {next.left}. Its clue comes from today’s players.
          </span>
        ) : next.url ? (
          <>
            <strong style={{ fontSize: 17 }}>A new Shade is live!</strong>
            <button className="btn" onClick={() => navigateTo(next.url ?? '')}>
              Play Shade #{p.day + 1}
            </button>
          </>
        ) : (
          <span className="muted" style={{ fontSize: 15 }}>
            Shade #{p.day + 1} is being posted. It’ll show up here in a minute.
          </span>
        )}
      </div>

      <div className="card stack">
        <span className="tag">Share result</span>
        <pre
          style={{
            margin: 0,
            padding: '10px 12px',
            fontSize: 15,
            whiteSpace: 'pre-wrap',
            fontFamily: 'var(--font)',
            background: 'var(--soft)',
            borderRadius: 12,
          }}
        >
          {preview.join('\n')}
        </pre>
        <span className="muted" style={{ fontSize: 14 }}>
          Posts this as your reply to the pinned results comment. It doesn’t show the answer.
        </span>
        {shareError && <span className="field-error">{shareError}</span>}
        <div className="row" style={{ gap: 10 }}>
          <button className="btn pink" style={{ flex: '1 1 auto' }} disabled={p.shared || sharing} onClick={(e) => void share(e)}>
            {p.shared ? 'Shared ✓' : sharing ? 'Sharing…' : 'Share result'}
          </button>
          <button
            className="btn ghost"
            style={{ flex: 'none', width: 'auto', whiteSpace: 'nowrap', paddingInline: 18 }}
            onClick={() => void copy()}
          >
            Copy text
          </button>
        </div>
      </div>

      <div className="card stack">
        <div className="spread" style={{ flexWrap: 'wrap', rowGap: 4 }}>
          <div className="row" style={{ alignItems: 'baseline', whiteSpace: 'nowrap' }}>
            <span style={{ fontSize: 30 }} aria-hidden>
              🔥
            </span>
            <span className="display" style={{ fontSize: 40, fontWeight: 700, lineHeight: 1, textShadow: '3px 3px 0 var(--orange)' }}>
              {p.stats.streak}
            </span>
            <span style={{ fontWeight: 500 }}>
              <Term tip={TIPS.streak}>day streak</Term>
            </span>
          </div>
          <span className="muted" style={{ fontSize: 14, whiteSpace: 'nowrap' }}>
            <Term tip={TIPS.best} bare>
              <span className="term-word">best</span> {p.stats.bestStreak}
            </Term>{' '}
            ·{' '}
            <Term tip={TIPS.bullseye} bare>
              🎯 {p.stats.bullseyes} <span className="term-word">{p.stats.bullseyes === 1 ? 'bullseye' : 'bullseyes'}</span>
            </Term>
          </span>
        </div>
        {me && <RankLine points={me.seasonMe?.score ?? 0} />}
        {me?.flair && <FlairToggle flair={me.flair} />}
        <MonthPalette
          season={p.stats.season}
          todayDate={Number((p.dateISO || new Date().toISOString()).slice(8, 10))}
          palette={p.stats.palette}
          seasonDays={p.stats.seasonDays}
        />
        <span className="muted" style={{ fontSize: 14 }}>
          {p.stats.palette.length} of {daysInSeason} <Term tip={TIPS.swatch}>swatches</Term> this season
        </span>
      </div>

      <div className="card stack">
        <div className="spread">
          <span className="tag">Everyone’s guesses</span>
          <button className="btn quiet" style={{ minHeight: 0, padding: 4 }} aria-busy={refreshing} onClick={() => void refresh()}>
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
        <GridCanvas
          target={p.result.target}
          mine={{ r: p.result.r, c: p.result.c }}
          heat={p.heat}
          replay={replay}
          label="Today's live heatmap"
        />
        {p.heat && <HeatLegend heat={p.heat} showMine target={p.result.target} />}
      </div>

      {meError && <ErrorCard message={meError} onRetry={() => void fetchMe()} />}
      {y && (
        <div className="card stack">
          <span className="tag">Your clue from Shade #{y.day}</span>
          <div className="display" style={{ fontSize: 22 }}>
            “{y.text}”
          </div>
          {y.played ? (
            <span>
              Picked as clue #{y.played.slot}! {y.played.guesses} {y.played.guesses === 1 ? 'player' : 'players'} guessed from it, averaging{' '}
              <strong>{y.played.avgScore}</strong>.
            </span>
          ) : (
            <span className="muted">
              {y.colorPicked ? '' : 'Your color wasn’t picked this time. '}
              {y.votes} vote{y.votes === 1 ? '' : 's'} · ranked #{y.rank} of {y.totalClues}
              {y.colorPicked ? '' : ' for your color'}
            </span>
          )}
        </div>
      )}

      {me && (
        <div className="card row" style={{ alignItems: 'flex-start', flexWrap: 'wrap', gap: 16 }}>
          <GuesserBoard me={me} />
          <Board
            title="Top clue writers"
            tip={TIPS.topClueWriters}
            rank={me.cluesmithRank}
            rows={me.cluesmithTop}
            mine={me.cluesmithMe}
            unit="pts"
            empty="No clue points yet this month. They’re added when each Shade ends."
            // Monthly only: said outright, since the guesser board beside it has Today / Month tabs.
            control={
              <span className="muted" style={{ fontSize: 13, fontWeight: 700 }}>
                This month
              </span>
            }
          />
        </div>
      )}

      {history.length > 0 && <PastShades days={history} />}
    </div>
  );
}
