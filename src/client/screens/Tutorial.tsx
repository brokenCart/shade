import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { cellAt, scoreGuess, type Cell } from '../../shared/grid';
import { Dots, MuteButton } from '../components/Bits';
import { Crayons, Wordmark } from '../components/Brand';
import { buzz } from '../lib/feel';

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
    body: 'Next you describe a new color in up to 3 words, without color words: “old swimming pool”, not “blue”. Players vote, and the best clue can become tomorrow’s puzzle.',
  },
];

/** `revisit`: opened from the header's "?" button, so it closes back to the game instead of starting it. */
export function Tutorial({ onDone, revisit = false }: { onDone: () => void; revisit?: boolean }) {
  const [i, setI] = useState(0);
  const [pick, setPick] = useState<Cell | null>(null);
  const practice = i === CARDS.length;
  const score = pick ? scoreGuess(pick, MINI_TARGET) : null;
  const last = CARDS.length; // the practice card
  const go = (to: number) => {
    const next = Math.max(0, Math.min(last, to));
    if (next === i) return;
    buzz(6);
    setI(next);
  };

  // Swipe left for the next card, right for the previous one. Taps (on the practice grid) don't move.
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const onPointerDown = (e: PointerEvent) => {
    swipe.current = { x: e.clientX, y: e.clientY };
  };
  const onPointerUp = (e: PointerEvent) => {
    const start = swipe.current;
    swipe.current = null;
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    go(dx < 0 ? i + 1 : i - 1);
  };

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
    <div className="screen">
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
        onPointerUp={onPointerUp}
        onPointerCancel={() => (swipe.current = null)}
      >
        <Crayons />

        {!practice ? (
          <div key={i} className="card stack pop" style={{ minHeight: 170 }}>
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
          <div className="card stack pop">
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
