import { useState, type ReactNode } from 'react';
import { showLoginPrompt } from '@devvit/web/client';
import type { ClueInfo } from '../../shared/api';
import { cellAt, cellLabel, type Cell } from '../../shared/grid';
import { ClueLine, ErrorCard, Header, Loupe } from '../components/Bits';
import { GridCanvas } from '../components/GridCanvas';
import { buzz } from '../lib/feel';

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
  onPeek: () => Promise<void>;
  onLock: (cell: Cell) => Promise<void>;
  extraTop?: ReactNode;
};

export function GuessScreen(p: Props) {
  const [sel, setSel] = useState<Cell | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  return (
    <div className="screen">
      <Header day={p.day} archive={p.archive} streak={p.streak} />
      {p.extraTop}
      {p.rolloverSoon && !p.archive && (
        <div className="banner">A new Shade drops at 00:00 UTC. Guesses you lock in now still count for #{p.day}.</div>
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

      <GridCanvas selected={sel} onSelect={setSel} label="Color grid. Tap the color you think the clue describes" />

      <div className="spread" style={{ minHeight: 28 }}>
        {sel ? (
          <span className="row" aria-live="polite">
            <span
              style={{ width: 22, height: 22, borderRadius: 6, background: cellAt(sel.r, sel.c).hex, display: 'inline-block' }}
            />
            <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{cellLabel(sel.r, sel.c)}</strong>
            <span className="muted" style={{ fontSize: 14 }}>
              fine-tune below
            </span>
          </span>
        ) : (
          <span className="muted">Tap a color on the grid.</span>
        )}
        {!p.archive && (
          <span className="muted" style={{ fontSize: 13 }}>
            {p.playCount} played
          </span>
        )}
      </div>

      {sel && <Loupe center={sel} onPick={setSel} />}

      {error && <ErrorCard message={error} />}

      {!p.loggedIn && !p.archive ? (
        <button className="btn" onClick={() => showLoginPrompt()}>
          Log in to play
        </button>
      ) : (
        <button
          className="btn"
          disabled={!sel || busy}
          onClick={() => {
            if (!sel) return;
            buzz([10, 30, 10]);
            void run(() => p.onLock(sel));
          }}
        >
          {busy ? 'Locking in…' : sel ? `Lock in ${cellLabel(sel.r, sel.c)}` : 'Lock in'}
        </button>
      )}

      {p.hasClue2 && !p.clue2 && (
        <button className="btn quiet" disabled={busy} onClick={() => void run(p.onPeek)}>
          Stuck? Peek at clue #2 — your score ×0.7
        </button>
      )}
    </div>
  );
}
