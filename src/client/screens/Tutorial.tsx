import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { cellAt, scoreGuess, type Cell } from '../../shared/grid';
import { Dots, MuteButton } from '../components/Bits';
import { Crayons, Wordmark } from '../components/Brand';
import { buzz, reducedMotion } from '../lib/feel';

const MINI_ROW0 = 0;
const MINI_COL0 = 6;
const MINI_TARGET: Cell = { r: 2, c: 8 }; // C-9, a ripe-banana yellow

const CARDS = [
  {
    title: 'Guess the color',
    body: 'Each day there’s one secret color on the grid and one clue, written by another player. Tap where you think the color is.',
  },
  {
    title: 'Closer scores more',
    body: 'You score up to 100 for how close you get. Score 80 or more and the color goes in your season palette.',
  },
  {
    title: 'Then you write the clues',
    body: 'Next you describe a new color in up to 3 words, without color words: “old swimming pool”, not “blue”. Players vote, and the best clue can become the next Shade’s puzzle.',
  },
];

/** `revisit`: opened from the header's "?" button, so it closes back to the game instead of starting it. */
export function Tutorial({ onDone, revisit = false }: { onDone: () => void; revisit?: boolean }) {
  const [i, setI] = useState(0);
  const [pick, setPick] = useState<Cell | null>(null);
  const practice = i === CARDS.length;
  const score = pick ? scoreGuess(pick, MINI_TARGET) : null;
  const last = CARDS.length; // the practice card
  // Which way the cards are moving: the new card slides in from the right going forward, from the left going back.
  const [dir, setDir] = useState<1 | -1>(1);
  const go = (to: number) => {
    const next = Math.max(0, Math.min(last, to));
    if (next === i) return;
    buzz(6);
    setDir(next > i ? 1 : -1);
    setI(next);
  };

  // Swipe left for the next card, right for the previous one. The card follows the finger, and springs back
  // if the swipe was too short. Taps (on the practice grid) don't move it.
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  // After a swipe that changes the card, the holder jumps straight back (the new card does the moving).
  const [instant, setInstant] = useState(false);
  const onPointerDown = (e: PointerEvent) => {
    swipe.current = { x: e.clientX, y: e.clientY };
    setInstant(false);
  };
  const onPointerMove = (e: PointerEvent) => {
    const start = swipe.current;
    if (!start) return;
    const dx = e.clientX - start.x;
    if (drag === null && (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(e.clientY - start.y))) return;
    // Past the first or last card, it only gives a little.
    const edge = (i === 0 && dx > 0) || (i === last && dx < 0);
    setDrag(edge ? dx * 0.25 : dx);
  };
  const endSwipe = (e?: PointerEvent) => {
    const start = swipe.current;
    swipe.current = null;
    setDrag(null);
    if (!start || !e) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    const to = Math.max(0, Math.min(last, dx < 0 ? i + 1 : i - 1));
    if (to === i) return; // pulled past the first or last card: spring back
    setInstant(true);
    go(to);
  };
  const still = reducedMotion();
  const dragStyle: CSSProperties =
    drag !== null && !still
      ? { transform: `translateX(${drag}px) rotate(${drag / 40}deg)`, transition: 'none' }
      : { transform: 'none', transition: instant ? 'none' : 'transform 260ms var(--spring)' };

  // Arrow keys do the same on a keyboard.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') go(i + 1);
      if (e.key === 'ArrowLeft') go(i - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    // Clip sideways so a dragged card slides off the screen edge without making the page scroll.
    <div className="screen" style={{ overflowX: 'clip' }}>
      <div className="spread">
        <Wordmark />
        <div className="row">
          <button className="btn quiet" onClick={onDone}>
            {revisit ? 'Close' : 'Skip'}
          </button>
          <MuteButton />
        </div>
      </div>
      <div
        className="stack"
        style={{ flex: 1, justifyContent: 'center', gap: 16, touchAction: 'pan-y' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endSwipe}
        onPointerCancel={() => endSwipe()}
        onPointerLeave={() => endSwipe()}
      >
        <Crayons />

        <div style={dragStyle}>
        {!practice ? (
          <div key={i} className="card stack slide-in" data-dir={dir > 0 ? 'next' : 'back'} style={{ minHeight: 170 }}>
            <span className="tag">
              {i + 1} / {CARDS.length}
            </span>
            <h2
              className="display"
              style={{ fontSize: 30, lineHeight: 1.1, margin: 0 }}
            >
              {CARDS[i]?.title}
            </h2>
            <p style={{ margin: 0, lineHeight: 1.45 }}>{CARDS[i]?.body}</p>
          </div>
        ) : (
          <div key="practice" className="card stack slide-in" data-dir={dir > 0 ? 'next' : 'back'}>
            <span className="tag">Try it</span>
            <p className="clue-big" style={{ fontSize: 34 }}>
              <span className="hl">“Ripe banana”</span>
            </p>
            <div
              role="group"
              aria-label="Practice grid"
              className="mini"
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(5, 1fr)',
                gap: 6,
                width: 'min(100%, 280px)',
                margin: '0 auto',
              }}
            >
              {Array.from({ length: 25 }, (_, k) => {
                const cell = {
                  r: MINI_ROW0 + Math.floor(k / 5),
                  c: MINI_COL0 + (k % 5),
                };
                const on = pick?.r === cell.r && pick.c === cell.c;
                const isTarget =
                  pick && cell.r === MINI_TARGET.r && cell.c === MINI_TARGET.c;
                return (
                  <button
                    key={k}
                    aria-label={`Row ${Math.floor(k / 5) + 1}, column ${(k % 5) + 1}${isTarget ? ', target' : ''}`}
                    aria-pressed={on}
                    disabled={pick !== null}
                    onClick={() => {
                      buzz(10);
                      setPick(cell);
                    }}
                    style={{
                      aspectRatio: '1',
                      borderRadius: 12,
                      background: cellAt(cell.r, cell.c).hex,
                      border:
                        on || isTarget
                          ? '2.5px solid var(--ink)'
                          : '2.5px solid transparent',
                      boxShadow:
                        on || isTarget ? '3px 3px 0 var(--shadow)' : 'none',
                      cursor: pick ? 'default' : 'pointer',
                      transition: 'transform 220ms var(--spring)',
                      transform: isTarget
                        ? 'scale(1.14) rotate(-4deg)'
                        : on
                          ? 'scale(1.06)'
                          : 'none',
                      fontSize: 20,
                    }}
                  >
                    {isTarget ? '🎯' : ''}
                  </button>
                );
              })}
            </div>
            <div
              aria-live="polite"
              style={{ minHeight: 44, textAlign: 'center' }}
            >
              {score === null ? (
                <span className="muted">
                  Tap the color the clue makes you picture.
                </span>
              ) : (
                <span>
                  <strong className="display" style={{ fontSize: 26 }}>
                    {score}
                  </strong>
                  /100.{' '}
                  {score === 100
                    ? 'Bullseye!'
                    : 'The real grid has 360 colors.'}
                </span>
              )}
            </div>
          </div>
        )}
        </div>

        <Dots count={CARDS.length + 1} at={i} onPick={go} />
        <div className="row">
          {i > 0 && (
            <button className="btn quiet" onClick={() => go(i - 1)}>
              Back
            </button>
          )}
          <button
            className="btn"
            style={{ flex: 1 }}
            disabled={practice && !pick && !revisit}
            onClick={() => (practice ? onDone() : go(i + 1))}
          >
            {practice ? (revisit ? 'Back to the game' : 'Play today’s Shade') : 'Next'}
          </button>
        </div>
      </div>
    </div>
  );
}
