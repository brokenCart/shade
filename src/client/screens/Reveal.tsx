import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { ClueInfo, GuessResult, Heatmap, UserStats } from '../../shared/api';
import { cellAt, cellLabel, PEEK_MULTIPLIER, scoreGuess } from '../../shared/grid';
import { ClueLine, CountUp, Header, HeatLegend, PaletteStrip } from '../components/Bits';
import { byline } from '../lib/clue';
import { GridCanvas } from '../components/GridCanvas';
import { Term } from '../components/Term';
import { TIPS } from '../lib/tips';
import { buzz, reducedMotion } from '../lib/feel';

type Props = {
  day: number;
  /** The player's real result on an archive day (not a practice round). */
  past?: boolean;
  result: GuessResult;
  heat: Heatmap | null;
  clue1: ClueInfo;
  clue2: ClueInfo | null;
  stats: UserStats;
  onContinue: () => void;
  continueLabel: string;
  footer?: ReactNode;
};

function verdictColor(score: number, bullseye: boolean): string {
  if (bullseye || score >= 90) return 'var(--yellow)';
  if (score >= 80) return 'var(--green)';
  if (score >= 60) return 'var(--blue)';
  return 'var(--pink)';
}

/** "You beat 64% of players so far today", or null when there's nobody to compare with. */
function beatLine(result: GuessResult, past: boolean): string | null {
  const { beat, archive } = result;
  if (beat === null || beat <= 0) return null;
  if (past) return beat >= 100 ? 'You beat every other player that day.' : `You beat ${beat}% of that day’s players.`;
  if (archive) return beat >= 100 ? 'You’d have beaten every player that day.' : `You’d have beaten ${beat}% of that day’s players.`;
  return beat >= 100 ? 'You beat every other player so far today.' : `You beat ${beat}% of players so far today.`;
}

function verdict(score: number, bullseye: boolean): string {
  if (bullseye) return 'Bullseye!';
  if (score >= 90) return 'Very close.';
  if (score >= 80) return 'Close.';
  if (score >= 60) return 'Nearby.';
  if (score >= 30) return 'Off.';
  return 'Far off.';
}

export function RevealScreen({ day, past = false, result, heat, clue1, clue2, stats, onContinue, continueLabel, footer }: Props) {
  const scoreRef = useRef<HTMLDivElement>(null);
  const paletteRef = useRef<HTMLDivElement>(null);
  const [flown, setFlown] = useState(!result.collected || reducedMotion());
  const [fly, setFly] = useState<CSSProperties | null>(null);
  const hex = cellAt(result.target.r, result.target.c).hex;
  const palette = flown ? stats.palette : stats.palette.filter((s) => s.day !== day);

  useEffect(() => {
    buzz(result.bullseye ? [20, 40, 20, 40, 60] : 15);
  }, [result.bullseye]);

  // Swatch flies from the score into the palette strip once the count-up lands.
  useEffect(() => {
    if (flown) return;
    const t1 = window.setTimeout(() => {
      const from = scoreRef.current?.getBoundingClientRect();
      // Land on the first empty paint pan (the slot this swatch will fill).
      const to = paletteRef.current?.querySelector('.palette .empty')?.getBoundingClientRect();
      if (!from || !to) return setFlown(true);
      setFly({ left: from.left + from.width / 2 - 24, top: from.top, width: 48, height: 48, background: hex });
      // Only move a swatch that is still flying: if the page was hidden, these frames can run after it was removed.
      requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          setFly((f) =>
            f ? { left: to.left, top: to.top, width: to.width, height: to.height, background: hex, borderRadius: '50%' } : null
          )
        )
      );
    }, 900);
    const t2 = window.setTimeout(() => {
      setFly(null);
      setFlown(true);
    }, 1650);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="screen">
      <Header day={day} archive={result.archive} streak={stats.streak} />
      <div className="spread" style={{ alignItems: 'flex-start' }}>
        <div ref={scoreRef}>
          <div className="row" style={{ alignItems: 'baseline', gap: 6 }}>
            <CountUp to={result.score} className="score-big" />
            <span className="muted" style={{ fontWeight: 600, fontSize: 18 }}>
              /100
            </span>
          </div>
          <span
            className="sticker pop"
            style={{ marginTop: 10, background: verdictColor(scoreGuess(result, result.target), result.bullseye), animationDelay: '500ms' }}
          >
            {verdict(scoreGuess(result, result.target), result.bullseye)}
          </span>
        </div>
        <div
          className="compare"
          aria-label={`Target ${cellLabel(result.target.r, result.target.c)}, you picked ${cellLabel(result.r, result.c)}`}
        >
          <figure>
            <span className="compare-swatch" style={{ background: hex }} />
            <figcaption>
              Target <strong>{cellLabel(result.target.r, result.target.c)}</strong>
            </figcaption>
          </figure>
          <figure>
            <span className="compare-swatch mine" style={{ background: cellAt(result.r, result.c).hex }} />
            <figcaption>
              Yours <strong>{cellLabel(result.r, result.c)}</strong>
            </figcaption>
          </figure>
        </div>
      </div>
      {beatLine(result, past) && <p className="beat-line">{beatLine(result, past)}</p>}
      {(result.peeked || result.archive || result.unranked) && (
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          {result.peeked && (
            <span className="pill">
              <Term tip={TIPS.peek} bare>
                2 <span className="term-word">clues</span>: {scoreGuess(result, result.target)} × {PEEK_MULTIPLIER} = {result.score}
              </Term>
            </span>
          )}
          {result.archive && <span className="pill">{past ? 'Your result from that day' : 'Practice · unscored'}</span>}
          {result.unranked && (
            <span className="pill">
              <Term tip={TIPS.unranked}>Not ranked today</Term>
            </span>
          )}
        </div>
      )}

      <GridCanvas
        target={result.target}
        mine={{ r: result.r, c: result.c }}
        heat={heat}
        label="Reveal: target, your pick and everyone's guesses"
      />
      {heat && <HeatLegend heat={heat} showMine archive={result.archive} target={result.target} />}

      <div className="card stack">
        <ClueLine clue={clue1} />
        {clue2 && (
          <span className="muted" style={{ fontSize: 15 }}>
            Clue #2: “{clue2.text}” {clue2.fromTeam ? '· from the Shade team' : `· by ${byline(clue2)}`}
          </span>
        )}
      </div>

      {!result.archive && (
        <div className="card stack" ref={paletteRef}>
          <div className="spread">
            <span className="tag">
              <Term tip={TIPS.palette}>Season palette</Term>
            </span>
            <span className="muted" style={{ fontSize: 14 }}>
              {result.collected ? (
                <>
                  <Term tip={TIPS.swatch}>Swatch</Term> collected
                </>
              ) : (
                <>
                  Score 80+ to collect a <Term tip={TIPS.swatch}>swatch</Term>
                </>
              )}
            </span>
          </div>
          <PaletteStrip swatches={palette} slots={Math.max(7, palette.length + 1)} />
        </div>
      )}

      {footer}
      <button className="btn" onClick={onContinue}>
        {continueLabel}
      </button>
      {fly && <div className="fly" style={fly} aria-hidden />}
    </div>
  );
}
