import { useMemo, useState } from 'react';
import type { CellRef } from '../../shared/api';
import { cellAt } from '../../shared/grid';
import { CLUE_MAX_CHARS, CLUE_MAX_WORDS, findColorWord, normalizeClue, validateClue } from '../../shared/rules';
import { Header } from '../components/Bits';
import { buzz } from '../lib/feel';

type Props = {
  day: number;
  streak: number;
  target: CellRef;
  existing: string | null;
  onSubmit: (text: string) => Promise<void>;
  onSkip: () => void;
};

export function ClueScreen({ day, streak, target, existing, onSubmit, onSkip }: Props) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const check = useMemo(() => validateClue(text), [text]);
  const showError = text.trim().length > 0 && !check.ok;
  // Name the word that broke the rule, so it's obvious what to change.
  const colorWord = !check.ok && check.code === 'color_word' ? findColorWord(normalizeClue(text)) : null;
  const errorText =
    showError && !check.ok ? (colorWord ? `“${colorWord}” is a color word. Try describing a thing instead.` : check.message) : serverError;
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
        <h2 className="display" style={{ fontSize: 26, lineHeight: 1.15, margin: 0 }}>
          Describe this color without naming it
        </h2>
        <span className="muted" style={{ fontSize: 15 }}>
          Players vote on clues for this color. The best one can become the next Shade’s puzzle, and you earn points when people guess well
          from it.
        </span>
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
            <span className="muted" style={{ fontSize: 15 }}>
              Up to {CLUE_MAX_WORDS} words, and no color words like “blue”.
            </span>
            <input
              className="input"
              value={text}
              maxLength={CLUE_MAX_CHARS + 8}
              placeholder="e.g. old swimming pool"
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
          <div id="clue-help" className="spread" style={{ fontSize: 15, minHeight: 20, alignItems: 'flex-start' }} aria-live="polite">
            <span className="field-error">{errorText ?? ''}</span>
            <span className="muted" style={{ flex: 'none', fontVariantNumeric: 'tabular-nums' }}>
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
