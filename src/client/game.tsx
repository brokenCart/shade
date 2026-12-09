import './index.css';

import { StrictMode, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { navigateTo, showToast } from '@devvit/web/client';
import type {
  ClueInfo,
  ClueResponse,
  GuessResponse,
  GuessResult,
  Heatmap,
  PeekResponse,
  StateResponse,
  UserStats,
  VoteResponse,
} from '../shared/api';
import type { Cell } from '../shared/grid';
import { ErrorCard, Header } from './components/Bits';
import { byline } from './lib/clue';
import { Crayons } from './components/Brand';
import { appReady, post, get, startJourney } from './lib/api';
import { store } from './lib/feel';
import { setHelpHandler } from './lib/help';
import { startMusicOnFirstGesture } from './lib/music';
import { ClueScreen } from './screens/Clue';
import { DoneScreen } from './screens/Done';
import { GuessScreen } from './screens/Guess';
import { RevealScreen } from './screens/Reveal';
import { Tutorial } from './screens/Tutorial';
import { VoteScreen } from './screens/Vote';

type Step = 'loading' | 'error' | 'tutorial' | 'guess' | 'reveal' | 'clue' | 'vote' | 'done';
/** `past`: the player's real result on an archive day, shown before any practice round. */
type Played = { result: GuessResult; heat: Heatmap | null; clue2: ClueInfo | null; stats: UserStats; past?: boolean };

const TUTORIAL_KEY = 'shade.tutorialDone.v1';

function Loading() {
  return (
    <div className="screen" aria-busy="true" aria-label="Loading Shade">
      <Crayons />
      <div className="skeleton" style={{ height: 28, width: 120 }} />
      <div className="skeleton" style={{ height: 46, width: '80%' }} />
      <div className="skeleton" style={{ width: '100%', aspectRatio: '30 / 19.2' }} />
      <div className="skeleton" style={{ height: 54 }} />
    </div>
  );
}

export const App = () => {
  const [step, setStep] = useState<Step>('loading');
  const [state, setState] = useState<StateResponse | null>(null);
  const [played, setPlayed] = useState<Played | null>(null);
  const [error, setError] = useState('');
  const [clue2, setClue2] = useState<ClueInfo | null>(null);
  const journeyStarted = useRef(false);

  const load = useCallback(
    (keepStep = false) =>
      get<StateResponse>('state')
        .then((s) => {
          setState(s);
          // A practice round starts with clue #2 hidden, even on a day the player already played.
          setClue2(s.pastGuess ? null : s.clue2);
          if (s.me.guess) setPlayed({ result: s.me.guess, heat: s.heatmap, clue2: s.clue2, stats: s.stats });
          if (s.pastGuess) setPlayed({ result: s.pastGuess, heat: s.heatmap, clue2: s.clue2, stats: s.stats, past: true });
          if (keepStep) return;
          if (s.mode === 'live' && s.me.guess) setStep('done');
          else if (s.pastGuess) setStep('reveal');
          else if (s.mode === 'live' && store.get(TUTORIAL_KEY) !== '1') setStep('tutorial');
          else setStep('guess');
          appReady();
          if (s.mode === 'live' && !s.me.guess && s.loggedIn && !journeyStarted.current) {
            journeyStarted.current = true;
            void startJourney();
          }
        })
        .catch((e: unknown) => {
          setError(e instanceof Error ? e.message : 'Couldn’t load Shade.');
          setStep('error');
        }),
    []
  );

  useEffect(() => {
    void load();
  }, [load]);

  // Each step is a new screen: start it at the top, not wherever the last one was scrolled to.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [step]);

  // How to play, from the header's "?": shown over the current screen, which stays mounted (so a half-written
  // clue or a picked cell survives) and comes back scrolled where it was.
  const [help, setHelp] = useState(false);
  const helpScroll = useRef(0);
  useEffect(
    () =>
      setHelpHandler(() => {
        helpScroll.current = window.scrollY;
        setHelp(true);
        window.scrollTo(0, 0);
      }),
    []
  );
  const closeHelp = () => {
    setHelp(false);
    requestAnimationFrame(() => window.scrollTo(0, helpScroll.current));
  };
  const withHelp = (screen: ReactNode) => (
    <>
      {help && <Tutorial revisit onDone={closeHelp} />}
      <div style={{ display: help ? 'none' : 'contents' }}>{screen}</div>
    </>
  );

  if (step === 'loading' || (!state && step !== 'error')) return <Loading />;
  if (step === 'error' || !state) {
    return withHelp(
      <div className="screen">
        <Header day={state?.day ?? 0} />
        <ErrorCard
          message={error}
          onRetry={() => {
            setStep('loading');
            void load();
          }}
        />
      </div>
    );
  }

  const archive = state.mode === 'archive';
  const stats = played?.stats ?? state.stats;
  const afterReveal = () => {
    if (played?.past) {
      setStep('guess'); // practice the day they already played
      return;
    }
    if (archive) {
      // Practice rounds can be replayed; with no live post to go to, try this day again.
      if (state.latestPostUrl) navigateTo(state.latestPostUrl);
      else setStep('guess');
      return;
    }
    if (!state.me.clue) setStep('clue');
    else if (!state.me.voted) setStep('vote');
    else setStep('done');
  };

  const screen = (() => {
    switch (step) {
      case 'tutorial':
        return (
          <Tutorial
            onDone={() => {
              store.set(TUTORIAL_KEY, '1');
              setStep('guess');
            }}
          />
        );

      case 'guess':
        return (
          <GuessScreen
            day={state.day}
            archive={archive}
            streak={stats.streak}
            clue1={state.clue1}
            clue2={clue2}
            hasClue2={state.hasClue2}
            loggedIn={state.loggedIn}
            playCount={state.playCount}
            rolloverSoon={state.rolloverSoon}
            unranked={state.unranked}
            extraTop={
              archive ? (
                <div className="banner stack" style={{ gap: 8 }}>
                  <span>This round isn’t scored and doesn’t affect your streak.</span>
                  {state.latestPostUrl && (
                    <button className="btn ghost" onClick={() => navigateTo(state.latestPostUrl ?? '')}>
                      Play today’s Shade #{state.currentDay}
                    </button>
                  )}
                </div>
              ) : null
            }
            onPeek={async () => {
              const r = await post<PeekResponse>('peek');
              setClue2(r.clue2);
            }}
            onLock={async (cell: Cell) => {
              const r = await post<GuessResponse>('guess', { r: cell.r, c: cell.c, peeked: archive && clue2 !== null });
              setPlayed({ result: r.result, heat: r.heatmap, clue2: r.clue2, stats: r.stats });
              if (!archive) setState({ ...state, me: { ...state.me, guess: r.result }, stats: r.stats, clueTarget: r.clueTarget });
              setStep('reveal');
            }}
          />
        );

      case 'reveal':
        if (!played) return <Loading />;
        return (
          <RevealScreen
            day={state.day}
            past={played.past === true}
            result={played.result}
            heat={played.heat}
            clue1={state.clue1}
            clue2={played.result.peeked ? played.clue2 : null}
            stats={played.stats}
            onContinue={afterReveal}
            continueLabel={
              played.past
                ? 'Practice it again'
                : archive
                  ? state.latestPostUrl
                    ? `Play today’s Shade #${state.currentDay}`
                    : 'Try again'
                  : state.me.clue
                    ? 'Continue'
                    : 'Your turn: write a clue'
            }
            footer={
              archive ? (
                <div className="card stack">
                  <span className="tag">Winners of this day’s clue round</span>
                  {state.archiveWinners?.length ? (
                    state.archiveWinners.map((w, i) => (
                      <div key={i}>
                        <span className="display" style={{ fontSize: 20 }}>
                          “{w.text}”
                        </span>{' '}
                        <span className="muted" style={{ fontSize: 14 }}>
                          {w.fromTeam ? 'from the Shade team' : `by ${byline(w)}`}
                        </span>
                      </div>
                    ))
                  ) : (
                    <span className="muted">No player clues were written for this day.</span>
                  )}
                  <span className="muted" style={{ fontSize: 14 }}>
                    {played.heat?.total === 1 ? '1 player' : `${played.heat?.total ?? 0} players`} guessed this day. The clue round is
                    closed.
                  </span>
                  {played.past && state.latestPostUrl && (
                    <button className="btn ghost" onClick={() => navigateTo(state.latestPostUrl ?? '')}>
                      Play today’s Shade #{state.currentDay}
                    </button>
                  )}
                </div>
              ) : null
            }
          />
        );

      case 'clue':
        if (!state.clueTarget) return <Loading />;
        return (
          <ClueScreen
            day={state.day}
            streak={stats.streak}
            target={state.clueTarget}
            existing={state.me.clue}
            onSubmit={async (text) => {
              const r = await post<ClueResponse>('clue', { text });
              showToast({ text: 'Clue saved. Good luck!', appearance: 'success' });
              setState({ ...state, me: { ...state.me, clue: r.text } });
              setStep(state.me.voted ? 'done' : 'vote');
            }}
            onSkip={() => setStep(state.me.voted ? 'done' : 'vote')}
          />
        );

      case 'vote':
        if (!state.clueTarget) return <Loading />;
        return (
          <VoteScreen
            day={state.day}
            streak={stats.streak}
            target={state.clueTarget}
            onSubmit={async (ids) => {
              await post<VoteResponse>('vote', { clueIds: ids });
              showToast({ text: ids.length > 1 ? 'Votes saved' : 'Vote saved', appearance: 'success' });
              setState({ ...state, me: { ...state.me, voted: true } });
              setStep('done');
            }}
            onDone={() => setStep('done')}
          />
        );

      case 'done':
        if (!played) return <Loading />;
        return (
          <DoneScreen
            day={state.day}
            dateISO={state.dateISO}
            result={played.result}
            heat={played.heat}
            clue1={state.clue1}
            stats={stats}
            clued={Boolean(state.me.clue)}
            voted={state.me.voted}
            shared={state.me.shared}
            onWriteClue={() => setStep('clue')}
            onVote={() => setStep('vote')}
            onShared={() => setState({ ...state, me: { ...state.me, shared: true } })}
            onRefresh={() => load(true)}
          />
        );
    }
  })();
  return withHelp(screen);
};

startMusicOnFirstGesture();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
