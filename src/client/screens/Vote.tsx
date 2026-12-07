import { useEffect, useState } from 'react';
import type { CellRef, CluesResponse, VoteChoice } from '../../shared/api';
import { cellAt } from '../../shared/grid';
import { MAX_VOTES } from '../../shared/rules';
import { ErrorCard, Header } from '../components/Bits';
import { get } from '../lib/api';
import { buzz } from '../lib/feel';

type Props = {
  day: number;
  streak: number;
  target: CellRef;
  onSubmit: (ids: string[]) => Promise<void>;
  onDone: () => void;
};

export function VoteScreen({ day, streak, target, onSubmit, onDone }: Props) {
  const [choices, setChoices] = useState<VoteChoice[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    get<CluesResponse>('clues')
      .then((r) => {
        setChoices(r.choices);
        setLoadError(null);
      })
      .catch((e: Error) => setLoadError(e.message));
  useEffect(() => {
    void load();
  }, []);

  const toggle = (id: string) => {
    buzz(6);
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= MAX_VOTES ? [p[1] ?? id, id] : [...p, id]));
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSubmit(picked);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t save your votes.');
    } finally {
      setBusy(false);
    }
  };

  const empty = choices?.length === 0;

  return (
    <div className="screen">
      <Header day={day} streak={streak} />
      <div className="row" style={{ alignItems: 'flex-start' }}>
        <div
          style={{
            width: 64,
            height: 64,
            flex: 'none',
            borderRadius: '46% 54% 50% 50% / 52% 46% 54% 48%',
            border: '2.5px solid var(--ink)',
            boxShadow: '3px 3px 0 var(--shadow)',
            background: cellAt(target.r, target.c).hex,
          }}
          role="img"
          aria-label="The color being clued"
        />
        <div className="stack" style={{ gap: 4 }}>
          <span className="tag">{empty ? 'Vote' : `Vote · pick up to ${MAX_VOTES}`}</span>
          <span className="display" style={{ fontSize: 21, lineHeight: 1.15 }}>
            {empty ? 'Nothing to vote on yet' : 'Which clue fits this color best?'}
          </span>
          <span className="muted" style={{ fontSize: 15 }}>
            {empty ? 'Nobody else has written a clue for this color so far.' : 'The top clue can become tomorrow’s puzzle.'}
          </span>
        </div>
      </div>

      {loadError && <ErrorCard message={loadError} onRetry={() => void load()} />}
      {!choices && !loadError && (
        <div className="stack">
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton" style={{ height: 50 }} />
          ))}
        </div>
      )}
      {empty && (
        <div className="card stack">
          <span>
            Check back later today. <strong>Vote on clues</strong> stays on your checklist until the next Shade.
          </span>
        </div>
      )}
      {choices && choices.length > 0 && (
        <div className="stack" role="group" aria-label="Clues">
          {choices.map((c) => (
            <button key={c.id} className="chip" aria-pressed={picked.includes(c.id)} onClick={() => toggle(c.id)}>
              <span className="stack" style={{ gap: 2, minWidth: 0 }}>
                <span>“{c.text}”</span>
                {c.fromTeam && (
                  <span className="muted" style={{ font: '500 12px var(--font)' }}>
                    from the Shade team
                  </span>
                )}
              </span>
            </button>
          ))}
        </div>
      )}

      {error && <ErrorCard message={error} />}
      {choices && choices.length > 0 && (
        <button className="btn" disabled={!picked.length || busy} onClick={() => void submit()}>
          {busy ? 'Voting…' : picked.length ? `Vote for ${picked.length} clue${picked.length > 1 ? 's' : ''}` : 'Pick a clue'}
        </button>
      )}
      {empty ? (
        <button className="btn" onClick={onDone}>
          See today’s results
        </button>
      ) : (
        <button className="btn quiet" onClick={onDone}>
          Skip voting
        </button>
      )}
    </div>
  );
}
