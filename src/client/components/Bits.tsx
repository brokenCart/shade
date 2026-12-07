import { useEffect, useState, useSyncExternalStore } from 'react';
import type { ClueInfo, Heatmap, PaletteSwatch } from '../../shared/api';
import { cellAt, cellLabel, COLS, ROWS, type Cell } from '../../shared/grid';
import { buzz, easeOut, reducedMotion } from '../lib/feel';
import { byline } from '../lib/clue';
import { isMuted, setMuted, subscribeMuted } from '../lib/music';
import { Wordmark } from './Brand';
import { TIPS } from '../lib/tips';
import { Term } from './Term';

/** 5×5 magnified neighbourhood of the selection for precise picks on small screens. */
export function Loupe({ center, onPick }: { center: Cell; onPick: (c: Cell) => void }) {
  const r0 = Math.min(ROWS - 5, Math.max(0, center.r - 2));
  const cells: Cell[] = [];
  for (let r = r0; r < r0 + 5; r++) for (let dc = -2; dc <= 2; dc++) cells.push({ r, c: (center.c + dc + COLS) % COLS });
  return (
    <div className="loupe" role="group" aria-label="Fine-tune your pick">
      {cells.map((cell) => {
        const on = cell.r === center.r && cell.c === center.c;
        return (
          <button
            key={`${cell.r},${cell.c}`}
            style={{ background: cellAt(cell.r, cell.c).hex }}
            aria-pressed={on}
            aria-label={cellLabel(cell.r, cell.c)}
            onClick={() => {
              buzz(6);
              onPick(cell);
            }}
          />
        );
      })}
    </div>
  );
}

export function Header({ day, archive, streak }: { day: number; archive?: boolean; streak?: number }) {
  return (
    <div className="spread">
      <div className="row">
        <Wordmark />
        {day > 0 && <span className="daybadge">#{day}</span>}
        {archive && <span className="pill">Archive</span>}
      </div>
      <div className="row">
        {streak !== undefined && streak > 0 && (
          <span className="pill streak">
            <Term tip={TIPS.streak}>
              <span aria-label={`${streak} day streak`}>🔥 {streak}</span>
            </Term>
          </span>
        )}
        <MuteButton />
      </div>
    </div>
  );
}

/** Music on/off. The first tap anywhere starts the music; this turns it off (and back on), remembered per device. */
export function MuteButton() {
  const muted = useSyncExternalStore(subscribeMuted, isMuted);
  return (
    <button className="mute" aria-label={muted ? 'Turn music on' : 'Turn music off'} onClick={() => setMuted(!muted)}>
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor" />
        {muted ? (
          <path d="M16 9.5l5 5M21 9.5l-5 5" />
        ) : (
          <path d="M15.5 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11" />
        )}
      </svg>
    </button>
  );
}

export function ClueLine({ clue, label }: { clue: ClueInfo; label?: string }) {
  return (
    <div className="stack" style={{ gap: 6 }}>
      {label && <span className="tag">{label}</span>}
      <p className="clue-big">
        <span className="hl">“{clue.text}”</span>
      </p>
      <span className="muted" style={{ fontSize: 14 }}>
        {clue.fromTeam ? 'from the Shade team' : `Clue by ${byline(clue)}`}
      </span>
    </div>
  );
}

export function PaletteStrip({ swatches, slots = 0 }: { swatches: PaletteSwatch[]; slots?: number }) {
  const empty = Math.max(0, slots - swatches.length);
  return (
    <div className="palette" aria-label={`Season palette: ${swatches.length} swatches`}>
      {swatches.map((s) => (
        <span key={s.day} style={{ background: s.hex }} title={`Shade #${s.day}`} data-swatch={s.day} />
      ))}
      {Array.from({ length: empty }, (_, i) => (
        <span key={`e${i}`} className="empty" />
      ))}
    </div>
  );
}

export function HeatLegend({ heat, showMine, archive = false }: { heat: Heatmap; showMine: boolean; archive?: boolean }) {
  return (
    <div className="legend">
      <span>
        <i style={{ background: 'var(--ink)', opacity: 0.75 }} />
        {heat.total} {heat.total === 1 ? 'guess' : 'guesses'}{archive ? '' : ' today'}
      </span>
      {showMine && (
        <span>
          <i style={{ border: '2px solid var(--ink)', background: 'var(--card)', boxSizing: 'border-box' }} />
          your pick
        </span>
      )}
      {heat.testLayer && (
        <span>
          <i style={{ border: '1.5px dashed var(--ink)', background: 'transparent', boxSizing: 'border-box' }} />
          Shade team test guesses
        </span>
      )}
    </div>
  );
}

/** Counts up to `to` with an ease-out over ~400ms (instant with reduced motion). */
export function CountUp({ to, className }: { to: number; className?: string }) {
  const still = reducedMotion();
  const [n, setN] = useState(0);
  useEffect(() => {
    if (still) return;
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = (now - start) / 600;
      setN(Math.round(to * easeOut(t)));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to, still]);
  return <span className={className}>{still ? to : n}</span>;
}

export function Dots({ count, at }: { count: number; at: number }) {
  return (
    <div className="dots" aria-hidden>
      {Array.from({ length: count }, (_, i) => (
        <span key={i} data-on={i === at} />
      ))}
    </div>
  );
}

export function ErrorCard({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="card stack" role="alert">
      <span className="tag" style={{ background: 'var(--red)' }}>
        Oops
      </span>
      <strong style={{ fontSize: 18 }}>Something went wrong.</strong>
      <span className="muted">{message}</span>
      {onRetry && (
        <button className="btn ghost" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}
