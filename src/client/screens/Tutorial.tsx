import { useState } from 'react';
import { cellAt, scoreGuess, type Cell } from '../../shared/grid';
import { Dots } from '../components/Bits';
import { buzz } from '../lib/feel';

const MINI_ROW0 = 0;
const MINI_COL0 = 6;
const MINI_TARGET: Cell = { r: 2, c: 8 }; // C-9, a ripe-banana yellow

const CARDS = [
  {
    title: 'One secret color a day',
    body: 'Somewhere on the grid is today’s color. You get one clue, written by a player yesterday. Tap where you think it is.',
  },
  {
    title: 'No color words',
    body: 'Clues can’t say “blue” or “gold”. They say things like “Old swimming pool”. That’s where the fun is.',
  },
  {
    title: 'You write tomorrow',
    body: 'After guessing, you get a fresh color to clue. Everyone votes, and the best clue becomes tomorrow’s puzzle.',
  },
];

export function Tutorial({ onDone }: { onDone: () => void }) {
  const [i, setI] = useState(0);
  const [pick, setPick] = useState<Cell | null>(null);
  const practice = i === CARDS.length;
  const score = pick ? scoreGuess(pick, MINI_TARGET) : null;

  return (
    <div className="screen" style={{ justifyContent: 'center' }}>
      <div className="spread">
        <span className="wordmark" style={{ fontSize: 22 }}>
          How to play
        </span>
        <button className="btn quiet" onClick={onDone}>
          Skip
        </button>
      </div>

      {!practice ? (
        <div key={i} className="card stack pop" style={{ minHeight: 170 }}>
          <span className="tag">
            {i + 1} / {CARDS.length}
          </span>
          <h2 className="display" style={{ fontSize: 28, margin: 0 }}>
            {CARDS[i]?.title}
          </h2>
          <p style={{ margin: 0, lineHeight: 1.45 }}>{CARDS[i]?.body}</p>
        </div>
      ) : (
        <div className="card stack pop">
          <span className="tag">Try it</span>
          <p className="clue-big" style={{ fontSize: 32 }}>
            “Ripe banana”
          </p>
          <div
            role="group"
            aria-label="Practice grid"
            style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 4, width: 'min(100%, 280px)', margin: '0 auto' }}
          >
            {Array.from({ length: 25 }, (_, k) => {
              const cell = { r: MINI_ROW0 + Math.floor(k / 5), c: MINI_COL0 + (k % 5) };
              const on = pick?.r === cell.r && pick.c === cell.c;
              const isTarget = pick && cell.r === MINI_TARGET.r && cell.c === MINI_TARGET.c;
              return (
                <button
                  key={k}
                  aria-label={`Row ${k / 5 + 1 | 0}, column ${(k % 5) + 1}${isTarget ? ', target' : ''}`}
                  aria-pressed={on}
                  disabled={pick !== null}
                  onClick={() => {
                    buzz(10);
                    setPick(cell);
                  }}
                  style={{
                    aspectRatio: '1',
                    border: 0,
                    borderRadius: 8,
                    background: cellAt(cell.r, cell.c).hex,
                    boxShadow: on || isTarget ? '0 0 0 2px var(--card), 0 0 0 4.5px var(--ink)' : 'none',
                    cursor: pick ? 'default' : 'pointer',
                    transition: 'transform 150ms',
                    transform: isTarget ? 'scale(1.08)' : 'none',
                  }}
                >
                  {isTarget ? '🎯' : ''}
                </button>
              );
            })}
          </div>
          <div aria-live="polite" style={{ minHeight: 44, textAlign: 'center' }}>
            {score === null ? (
              <span className="muted">Tap the color the clue makes you picture.</span>
            ) : (
              <span>
                <strong className="display" style={{ fontSize: 26 }}>
                  {score}
                </strong>
                /100 — {score === 100 ? 'bullseye!' : score >= 80 ? 'great read.' : 'close-ish. The real grid is bigger!'}
              </span>
            )}
          </div>
        </div>
      )}

      <Dots count={CARDS.length + 1} at={i} />
      <button className="btn" disabled={practice && !pick} onClick={() => (practice ? onDone() : setI(i + 1))}>
        {practice ? 'Play today’s Shade' : 'Next'}
      </button>
    </div>
  );
}
