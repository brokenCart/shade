import { useEffect, useRef, useState, type ReactNode } from 'react';
import { showLoginPrompt } from '@devvit/web/client';
import type { ClueInfo } from '../../shared/api';
import { cellAt, cellLabel, type Cell } from '../../shared/grid';
import { ClueLine, ErrorCard, Header, Loupe } from '../components/Bits';
import { GridCanvas } from '../components/GridCanvas';
import { buzz, reducedMotion } from '../lib/feel';

type Props = {
  day: number;
  archive: boolean;
  streak: number;
  clue1: ClueInfo;
  clue2: ClueInfo | null;
  hasClue2: boolean;
  loggedIn: boolean;
  playCount: number;
  rolloverSoon: boolean;
  /** The player saw today's answer in yesterday's clue round. */
  unranked: boolean;
  onPeek: () => Promise<void>;
  onLock: (cell: Cell) => Promise<void>;
  extraTop?: ReactNode;
};

export function GuessScreen(p: Props) {
  const [sel, setSel] = useState<Cell | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Showing clue #2 costs 30% of the score for good, so it takes a second tap.
  const [confirmPeek, setConfirmPeek] = useState(false);
  const lockRef = useRef<HTMLButtonElement>(null);

  // On short screens the fine-tune swatches push Lock in below the fold: bring it into view after a pick.
  useEffect(() => {
    if (!sel) return;
    lockRef.current?.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
  }, [sel]);

  useEffect(() => {
    if (!confirmPeek) return;
    const t = window.setTimeout(() => setConfirmPeek(false), 4000);
    return () => window.clearTimeout(t);
  }, [confirmPeek]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const canLock = p.loggedIn || p.archive;
  const lock = () => {
    if (!sel || busy || !canLock) return;
    buzz([10, 30, 10]);
    void run(() => p.onLock(sel));
  };

  return (
    <div className="screen">
      <Header day={p.day} archive={p.archive} streak={p.streak} />
      {p.extraTop}
      {p.unranked && !p.archive && (
        <div className="banner">
          You saw this color in the previous Shade’s clue round, so this score stays off the leaderboard. Your streak still counts.
        </div>
      )}
      {p.rolloverSoon && !p.archive && (
        <div className="banner">The next Shade is about to start. Guesses locked in before it does count for #{p.day}.</div>
      )}
      <ClueLine clue={p.clue1} label={p.archive ? 'This day’s clue' : 'Today’s clue'} />
      {p.clue2 && (
        <div className="card pop" style={{ padding: '10px 14px' }}>
          <span className="tag">Clue #2</span>
          <div className="display" style={{ fontSize: 22 }}>
            “{p.clue2.text}”
          </div>
        </div>
      )}

      <GridCanvas selected={sel} onSelect={setSel} onConfirm={lock} label="Color grid. Tap the color you think the clue describes" />

      <div className="spread" style={{ minHeight: 28 }}>
        {sel ? (
          <span className="row" aria-live="polite">
            <span
              style={{
                width: 24,
                height: 24,
                borderRadius: '50%',
                border: '2px solid var(--ink)',
                background: cellAt(sel.r, sel.c).hex,
                display: 'inline-block',
              }}
            />
            <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{cellLabel(sel.r, sel.c)}</strong>
            <span className="muted" style={{ fontSize: 15 }}>
              tap below to fine-tune
            </span>
          </span>
        ) : (
          <span className="muted">Tap the color it describes.</span>
        )}
        {!p.archive && (
          <span className="muted" style={{ fontSize: 14 }}>
            {p.playCount} played
          </span>
        )}
      </div>

      {sel && <Loupe center={sel} onPick={setSel} />}

      {error && <ErrorCard message={error} />}

      {!canLock ? (
        <button className="btn" onClick={() => showLoginPrompt()}>
          Log in to play
        </button>
      ) : (
        <button ref={lockRef} className="btn" disabled={!sel || busy} onClick={lock}>
          {busy ? 'Locking in…' : sel ? `Lock in ${cellLabel(sel.r, sel.c)}` : 'Lock in'}
        </button>
      )}

      {p.hasClue2 && !p.clue2 && canLock && (
        <button
          className="btn quiet"
          disabled={busy}
          aria-live="polite"
          onClick={() => {
            if (!confirmPeek) {
              buzz(6);
              setConfirmPeek(true);
              return;
            }
            setConfirmPeek(false);
            void run(p.onPeek);
          }}
        >
          {confirmPeek ? 'Tap again to show it. Your score will be ×0.7' : 'Stuck? Show clue #2 (×0.7)'}
        </button>
      )}
    </div>
  );
}
