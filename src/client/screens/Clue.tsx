import { useMemo, useState } from 'react';
import type { CellRef } from '../../shared/api';
import { cellAt } from '../../shared/grid';
import { CLUE_MAX_CHARS, normalizeClue, validateClue } from '../../shared/rules';
import { Header } from '../components/Bits';
import { buzz } from '../lib/feel';

type Props = {
  day: number;
  streak: number;
  target: CellRef;
  /** How many clue colors there are today. */
  colors: number;
  existing: string | null;
  onSubmit: (text: string) => Promise<void>;
  onSkip: () => void;
};

export function ClueScreen({ day, streak, target, colors, existing, onSubmit, onSkip }: Props) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const check = useMemo(() => validateClue(text), [text]);
  const showError = text.trim().length > 0 && !check.ok;
  const hex = cellAt(target.r, target.c).hex;

  const submit = async () => {
    if (!check.ok) return;
    setBusy(true);
    setServerError(null);
    try {
      buzz(10);
      await onSubmit(check.text);
    } catch (e) {
      setServerError(e instanceof Error ? e.message : 'Couldn’t save your clue.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="screen">
      <Header day={day} streak={streak} />
      <div className="stack" style={{ gap: 4 }}>
        <span className="tag">Your turn · write a clue</span>
        <h2 className="display" style={{ fontSize: 26, margin: 0 }}>
          Describe this color without naming it
        </h2>
        {colors > 1 && (
          <span className="muted" style={{ fontSize: 14 }}>
            Players get one of {colors} colors today. One of them becomes tomorrow’s puzzle.
          </span>
        )}
      </div>
      <div className="swatch-big pop" style={{ background: hex }} role="img" aria-label="Today's clue color" />

      {existing ? (
        <div className="card stack">
          <span className="tag">Your clue</span>
          <div className="display" style={{ fontSize: 24 }}>
            “{existing}”
          </div>
          <button className="btn" onClick={onSkip}>
            Vote on other clues
          </button>
        </div>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <label className="stack" style={{ gap: 6 }}>
            <span className="muted" style={{ fontSize: 14 }}>
              Up to 3 words. No color words: “old swimming pool”, not “blue”.
            </span>
            <input
              className="input"
              value={text}
              maxLength={CLUE_MAX_CHARS + 8}
              placeholder="Your clue"
              autoComplete="off"
              autoCapitalize="sentences"
              enterKeyHint="send"
              aria-invalid={showError}
              aria-describedby="clue-help"
              onChange={(e) => {
                setText(e.target.value);
                setServerError(null);
              }}
            />
          </label>
          <div id="clue-help" className="spread" style={{ fontSize: 14, minHeight: 20 }} aria-live="polite">
            <span>{showError && !check.ok ? check.message : serverError ?? ''}</span>
            <span className="muted" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {normalizeClue(text).length}/{CLUE_MAX_CHARS}
            </span>
          </div>
          <button className="btn" type="submit" disabled={!check.ok || busy}>
            {busy ? 'Saving…' : 'Submit clue'}
          </button>
          <button className="btn quiet" type="button" onClick={onSkip}>
            Skip to voting
          </button>
        </form>
      )}
    </div>
  );
}
