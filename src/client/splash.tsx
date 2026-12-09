import './index.css';

import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { context, requestExpandedMode } from '@devvit/web/client';
import type { SplashResponse } from '../shared/api';
import { Crayons, Wordmark } from './components/Brand';

type PostData = { day?: number; clue?: string };

function readPostData(): PostData {
  try {
    return (context?.postData ?? {}) as PostData;
  } catch {
    return {};
  }
}

/** Feed preview: wordmark, today's clue, play count, Play. No canvas work until the tap. */
export const Splash = () => {
  const pd = readPostData();
  const [info, setInfo] = useState<SplashResponse | null>(null);

  useEffect(() => {
    fetch('/api/splash')
      .then((r) => (r.ok ? (r.json() as Promise<SplashResponse>) : null))
      .then((d) => d && setInfo(d))
      .catch(() => undefined);
  }, []);

  const day = info?.day ?? pd.day;
  const clue = info?.clue ?? pd.clue;
  const archive = info?.mode === 'archive';
  const mine = info?.mine ?? null;

  return (
    <div className="flex flex-col items-center justify-center h-full gap-3 px-5 text-center" style={{ overflow: 'hidden' }}>
      <Crayons />
      <div className="row" style={{ justifyContent: 'center', gap: 12 }}>
        <Wordmark size={40} />
        {day ? <span className="daybadge">#{day}</span> : null}
        {archive && <span className="pill">Archive</span>}
      </div>
      <p className="clue-big" style={{ fontSize: 'clamp(26px, 7.5vw, 40px)', minHeight: '1.15em', maxWidth: 520 }}>
        {clue ? <span className="hl">“{clue}”</span> : ' '}
      </p>
      {mine && (
        <p style={{ margin: 0, fontWeight: 700, fontSize: 18 }}>
          You scored {mine.score}
          {archive ? ' that day' : mine.streak > 0 ? ` · 🔥${mine.streak}` : ''}
        </p>
      )}
      <button
        className={mine ? 'btn blue' : 'btn'}
        style={{ minWidth: 200, fontSize: 20 }}
        onClick={(e) => requestExpandedMode(e.nativeEvent, 'game')}
      >
        {archive ? (mine ? 'See your result' : 'Practice') : mine ? 'See results' : 'Play'}
      </button>
      <p className="muted" style={{ margin: 0, minHeight: '1.3em', fontSize: 15 }}>
        {info
          ? archive
            ? mine
              ? 'An earlier Shade · practice it again inside'
              : 'An earlier Shade · not scored'
            : mine
              ? `${info.playCount} played · write a clue and vote for the next Shade`
              : `Find the color this clue describes · ${info.playCount ? `${info.playCount} played` : 'be the first'}`
          : ' '}
      </p>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>
);
