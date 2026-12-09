import { useEffect, useState, useSyncExternalStore } from 'react';
import type { CellRef, ClueInfo, Heatmap, PaletteSwatch, SeasonDay } from '../../shared/api';
import { cellAt, cellLabel, COLS, ROWS, type Cell } from '../../shared/grid';
import { buzz, easeOut, reducedMotion } from '../lib/feel';
import { byline } from '../lib/clue';
import { openHelp } from '../lib/help';
import { isMuted, setMuted, subscribeMuted } from '../lib/music';
import { Wordmark } from './Brand';
import { TIPS } from '../lib/tips';
import { Term } from './Term';

/** 5×5 magnified neighborhood of the selection for precise picks on small screens. */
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
    <div className="spread" style={{ gap: 8 }}>
      <div className="row" style={{ gap: 8 }}>
        <Wordmark />
        {day > 0 && <span className="daybadge">#{day}</span>}
        {archive && <span className="pill">Archive</span>}
      </div>
      <div className="row" style={{ gap: 8 }}>
        {/* An old day's post doesn't change the streak, so it isn't shown there (and leaves room on small phones). */}
        {!archive && streak !== undefined && streak > 0 && (
          <span className="pill streak">
            <Term tip={TIPS.streak} bare>
              <span aria-label={`${streak} day streak`}>🔥 {streak}</span>
            </Term>
          </span>
        )}
        <HelpButton />
        <MuteButton />
      </div>
    </div>
  );
}

/** Opens the how-to-play cards over the current screen. */
export function HelpButton() {
  return (
    <button className="mute help" aria-label="How to play" onClick={openHelp}>
      ?
    </button>
  );
}

/** Music on/off. The first tap anywhere starts the music; this turns it off (and back on), remembered per device. */
export function MuteButton() {
  const muted = useSyncExternalStore(subscribeMuted, isMuted);
  return (
    <button className="mute" aria-label={muted ? 'Turn music on' : 'Turn music off'} onClick={() => setMuted(!muted)}>
      <svg
        viewBox="0 0 24 24"
        width="20"
        height="20"
        aria-hidden
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor" />
        {muted ? <path d="M16 9.5l5 5M21 9.5l-5 5" /> : <path d="M15.5 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11" />}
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
      <span className="muted" style={{ fontSize: 15 }}>
        {clue.fromTeam ? 'Clue from the Shade team' : `Clue by ${byline(clue)}`}
      </span>
    </div>
  );
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Dark text on light swatches, light text on dark ones. */
function inkOn(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const lum = 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
  return lum > 150 ? 'var(--dark-ink)' : '#fff';
}

/**
 * The season's palette as a month calendar (weeks start Monday). Each date's bubble shows that day's swatch,
 * a Shade without a swatch, a date with no Shade, or a date still to come.
 */
export function MonthPalette({
  season,
  todayDate,
  palette,
  seasonDays,
}: {
  season: string;
  todayDate: number;
  palette: PaletteSwatch[];
  seasonDays: SeasonDay[];
}) {
  const [y = 2026, m = 1] = season.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const offset = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  const hexByDay = new Map(palette.map((s) => [s.day, s.hex]));
  const month = MONTHS[m - 1] ?? '';

  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="month" role="list" aria-label={`Season palette for ${month}`}>
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
          <span key={`w${i}`} className="wd" aria-hidden>
            {d}
          </span>
        ))}
        {Array.from({ length: offset }, (_, i) => (
          <span key={`o${i}`} aria-hidden />
        ))}
        {Array.from({ length: daysInMonth }, (_, i) => {
          const date = i + 1;
          const shades = (seasonDays ?? []).filter((d) => d.date === date); // missing if the server is older
          // Usually one Shade a date; extra mod rollovers can add more, so split the bubble between their colors.
          const hexes = shades.map((d) => hexByDay.get(d.day)).filter((h): h is string => Boolean(h));
          const fill =
            hexes.length > 1
              ? `conic-gradient(${hexes.map((h, k) => `${h} ${(k * 100) / hexes.length}% ${((k + 1) * 100) / hexes.length}%`).join(', ')})`
              : hexes[0];
          const kind = fill ? 'swatch' : shades.length ? 'missed' : date > todayDate ? 'upcoming' : 'none';
          const shadeLabel = shades.length ? `Shade #${shades.map((d) => d.day).join(', #')}` : '';
          const label = {
            swatch: `${shadeLabel}: ${hexes.length > 1 ? `${hexes.length} swatches` : 'swatch'} collected`,
            missed: `${shadeLabel}: no swatch`,
            none: 'no Shade this day',
            upcoming: 'still to come',
          }[kind];
          return (
            <span
              key={date}
              role="listitem"
              className={`cell ${kind}${date === todayDate ? ' today' : ''}`}
              style={fill ? { background: fill, color: inkOn(hexes[0] ?? '#ffffff') } : undefined}
              title={`${month} ${date}: ${label}`}
              aria-label={`${month} ${date}: ${label}`}
            >
              {date}
            </span>
          );
        })}
      </div>
      <div className="legend month-key">
        <span>
          <i className="cell-key swatch" /> swatch
        </span>
        <span>
          <i className="cell-key missed" /> no swatch
        </span>
        <span>
          <i className="cell-key none" /> no Shade
        </span>
        <span>
          <i className="cell-key upcoming" /> to come
        </span>
      </div>
    </div>
  );
}

export function PaletteStrip({ swatches, slots = 0 }: { swatches: PaletteSwatch[]; slots?: number }) {
  const empty = Math.max(0, slots - swatches.length);
  return (
    <div className="palette" aria-label={`Season palette: ${swatches.length} ${swatches.length === 1 ? 'swatch' : 'swatches'}`}>
      {swatches.map((s) => (
        <span key={s.day} style={{ background: s.hex }} title={`Shade #${s.day}`} data-swatch={s.day} />
      ))}
      {Array.from({ length: empty }, (_, i) => (
        <span key={`e${i}`} className="empty" />
      ))}
    </div>
  );
}

/** "Most picked: C-8, the answer! · 12 players", or null while there are too few guesses to say. */
function crowdLine(heat: Heatmap, target: CellRef | undefined): string | null {
  if (heat.total < 3) return null;
  const counts = Object.entries(heat.cells);
  const most = Math.max(0, ...counts.map(([, n]) => n));
  if (most < 2) return null; // everyone picked a different cell
  const top = counts.filter(([, n]) => n === most).map(([key]) => key);
  if (top.length > 2) return null;
  const labels = top.map((key) => {
    const [r = 0, c = 0] = key.split(',').map(Number);
    const hit = target && target.r === r && target.c === c;
    return `${cellLabel(r, c)}${hit ? ', the answer!' : ''}`;
  });
  return `Most picked: ${labels.join(' and ')} · ${most} players${top.length > 1 ? ' each' : ''}`;
}

export function HeatLegend({
  heat,
  showMine,
  archive = false,
  target,
}: {
  heat: Heatmap;
  showMine: boolean;
  archive?: boolean;
  target?: CellRef;
}) {
  const crowd = crowdLine(heat, target);
  return (
    <div className="legend">
      {crowd && <strong className="crowd-line">{crowd}</strong>}
      <span>
        <i style={{ background: 'var(--ink)', opacity: 0.75 }} />
        {heat.total} {heat.total === 1 ? 'guess' : 'guesses'}
        {archive ? '' : ' today'}
      </span>
      {showMine && (
        <span>
          <svg className="pin-key" viewBox="0 0 12 18" aria-hidden="true">
            <path d="M6 17 L1.82 7.92 A4.6 4.6 0 1 1 10.18 7.92 Z" />
            <circle cx="6" cy="6" r="2" />
          </svg>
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

/** Counts up to `to` with an ease-out over ~600ms (instant with reduced motion). */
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

/** Step dots. With `onPick`, each dot is a button that jumps to its step. */
export function Dots({ count, at, onPick }: { count: number; at: number; onPick?: (i: number) => void }) {
  if (!onPick) {
    return (
      <div className="dots" aria-hidden>
        {Array.from({ length: count }, (_, i) => (
          <span key={i} data-on={i === at} />
        ))}
      </div>
    );
  }
  return (
    <div className="dots" role="group" aria-label="Steps">
      {Array.from({ length: count }, (_, i) => (
        <button
          key={i}
          className="dot-btn"
          aria-label={`Step ${i + 1} of ${count}`}
          aria-current={i === at ? 'step' : undefined}
          onClick={() => onPick(i)}
        >
          <span data-on={i === at} />
        </button>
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
