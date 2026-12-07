import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { ClueInfo, GuessResult, Heatmap, UserStats } from '../../shared/api';
import { cellAt, cellLabel, scoreGuess } from '../../shared/grid';
import { ClueLine, CountUp, Header, HeatLegend, PaletteStrip } from '../components/Bits';
import { GridCanvas } from '../components/GridCanvas';
import { buzz, reducedMotion } from '../lib/feel';

type Props = {
  day: number;
  result: GuessResult;
  heat: Heatmap | null;
  clue1: ClueInfo;
  clue2: ClueInfo | null;
  stats: UserStats;
  onContinue: () => void;
  continueLabel: string;
  footer?: ReactNode;
};

function verdict(score: number, bullseye: boolean): string {
  if (bullseye) return 'Bullseye!';
  if (score >= 90) return 'So close.';
  if (score >= 80) return 'Great read.';
  if (score >= 60) return 'Right neighbourhood.';
  if (score >= 30) return 'Hmm, a different picture.';
  return 'The clue took you elsewhere.';
}

export function RevealScreen({ day, result, heat, clue1, clue2, stats, onContinue, continueLabel, footer }: Props) {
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
      const to = paletteRef.current?.getBoundingClientRect();
      if (!from || !to) return setFlown(true);
      const slot = palette.length;
      const x = to.left + (slot % Math.floor(to.width / 26)) * 26;
      setFly({ left: from.left + from.width / 2 - 24, top: from.top, width: 48, height: 48, background: hex });
      requestAnimationFrame(() =>
        requestAnimationFrame(() => setFly({ left: x, top: to.top, width: 22, height: 22, background: hex, borderRadius: 6 }))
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
      <div className="spread" style={{ alignItems: 'flex-end' }}>
        <div ref={scoreRef}>
          <div className="row" style={{ alignItems: 'baseline', gap: 6 }}>
            <CountUp to={result.score} className="score-big" />
            <span className="muted" style={{ fontWeight: 600 }}>
              /100
            </span>
          </div>
          <div style={{ fontWeight: 600 }}>{verdict(scoreGuess(result, result.target), result.bullseye)}</div>
        </div>
        <div className="stack" style={{ alignItems: 'flex-end', gap: 6 }}>
          {result.bullseye && <span className="pill pop">🎯 Bullseye</span>}
          {result.peeked && <span className="pill">2 clues ×0.7</span>}
          {result.archive && <span className="pill">Practice · unscored</span>}
        </div>
      </div>

      <GridCanvas target={result.target} mine={{ r: result.r, c: result.c }} heat={heat} label="Reveal: target, your pick and everyone's guesses" />
      <div className="spread" style={{ fontSize: 14 }}>
        <span className="row">
          <span style={{ width: 18, height: 18, borderRadius: 5, background: hex, display: 'inline-block' }} />
          Target <strong>{cellLabel(result.target.r, result.target.c)}</strong>
        </span>
        <span className="muted">
          You picked <strong>{cellLabel(result.r, result.c)}</strong>
        </span>
      </div>
      {heat && <HeatLegend heat={heat} showMine archive={result.archive} />}

      <div className="card stack">
        <ClueLine clue={clue1} />
        {clue2 && (
          <span className="muted" style={{ fontSize: 14 }}>
            Clue #2: “{clue2.text}” {clue2.fromTeam ? '· from the Shade team' : `· by u/${clue2.author}`}
          </span>
        )}
      </div>

      {!result.archive && (
        <div className="card stack" ref={paletteRef}>
          <div className="spread">
            <span className="tag">Season palette</span>
            <span className="muted" style={{ fontSize: 13 }}>
              {result.collected ? 'Swatch collected!' : 'Score 80+ to collect a swatch'}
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
