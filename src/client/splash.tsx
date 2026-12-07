import './index.css';

import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { context, requestExpandedMode } from '@devvit/web/client';
import type { SplashResponse } from '../shared/api';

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

  return (
    <div
      className="flex flex-col items-center justify-center h-full gap-4 px-6 text-center"
      style={{ background: 'var(--bg)' }}
    >
      <div
        aria-hidden
        style={{
          width: 'min(260px, 70%)',
          height: 10,
          borderRadius: 999,
          background:
            'linear-gradient(90deg, oklch(0.7 0.15 0), oklch(0.75 0.15 60), oklch(0.85 0.16 100), oklch(0.72 0.17 150), oklch(0.7 0.12 210), oklch(0.6 0.15 265), oklch(0.62 0.17 320), oklch(0.7 0.15 360))',
        }}
      />
      <div className="row" style={{ justifyContent: 'center' }}>
        <span className="wordmark" style={{ fontSize: 30 }}>
          Shade
        </span>
        {day ? (
          <span className="muted" style={{ fontSize: 20, fontWeight: 600 }}>
            #{day}
          </span>
        ) : null}
        {archive && <span className="pill">Archive</span>}
      </div>
      <p className="clue-big" style={{ fontSize: 'clamp(26px, 7vw, 40px)', minHeight: '1.1em' }}>
        {clue ? `“${clue}”` : ' '}
      </p>
      <p className="muted" style={{ margin: 0, minHeight: '1.3em', fontSize: 14 }}>
        {info ? (archive ? 'Practice an old day' : `${info.playCount} ${info.playCount === 1 ? 'player' : 'players'} so far`) : ' '}
      </p>
      <button className="btn" style={{ minWidth: 180 }} onClick={(e) => requestExpandedMode(e.nativeEvent, 'game')}>
        {archive ? 'Practice' : 'Play'}
      </button>
      <p className="muted" style={{ margin: 0, fontSize: 12 }}>
        Find the secret color from one clue
      </p>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>
);
