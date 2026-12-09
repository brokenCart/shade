// Local preview: serves the client with Vite and answers /api/* with the REAL game logic
// (src/server/core) over an in-memory Redis. No Reddit, no Devvit login needed.
// Run: npm run preview:local, then open http://localhost:5174/game.html
//   ?as=<name>  play as another user     (default "you")
//   ?day=<n>    open an older day's post (archive mode)
// The clues below are preview fixtures only; they are not the game's seed content.
import { defineConfig, type Plugin, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../src/client', import.meta.url));
const repo = fileURLToPath(new URL('../..', import.meta.url));

const FIXTURE_SEED = {
  days: [
    { day: 1, target: 'G-17', clue1: 'Old swimming pool', clue2: 'Hospital scrubs', testGuesses: ['G-16', 'F-17', 'G-18'] },
    { day: 2, target: 'C-9', clue1: 'Ripe banana', clue2: 'School bus', extraClues: ['Rubber duck'] },
    { day: 3, target: 'H-2', clue1: 'Brick wall', clue2: '' },
  ],
};

function api(): Plugin {
  let state: Promise<{ deps: unknown; mod: Record<string, any>; posts: Map<number, string> }> | null = null;

  const boot = async (server: ViteDevServer) => {
    const load = (p: string) => server.ssrLoadModule(`/@fs${repo}src/${p}`) as Promise<Record<string, any>>;
    const [game, rollover, seed, fake, flair] = await Promise.all([
      load('server/core/game.ts'),
      load('server/core/rollover.ts'),
      load('server/core/seed.ts'),
      load('server/test/fakeRedis.ts'),
      load('server/core/flair.ts'),
    ]);
    const { redis } = fake.createFakeRedis();
    const deps = { redis, now: () => new Date() };
    const posts = new Map<number, string>();
    const reddit = {
      createDayPost: async ({ day }: { day: number }) => {
        const postId = `t3_preview${day}`;
        posts.set(day, postId);
        return { postId };
      },
      createPinnedComment: async ({ postId }: { postId: string }) => ({ commentId: `t1_${postId}` }),
    };
    await seed.loadSeedIntoRedis(redis, seed.parseSeedFile(FIXTURE_SEED));
    // Day 1 with some fixture players, then roll to day 2 so day 1 becomes an archive.
    await rollover.runRollover(deps, reddit, { source: 'install' });
    const p1 = posts.get(1);
    const guesses: Array<[string, number, number]> = [
      ['ana', 6, 16],
      ['ben', 6, 17],
      ['cy', 5, 16],
      ['dee', 7, 15],
      ['eli', 6, 18],
      ['fox', 4, 17],
    ];
    for (const [name, r, c] of guesses) await game.submitGuess(deps, { uid: `t2_${name}`, username: name, postId: p1 }, r, c);
    // Clue writers given clue color 0 (the seed's yellow), so the fixture clues fit tomorrow's answer.
    const colors = game.clueCells(await game.getDay(redis, 1)).length;
    const writers = 'gus hal ivy jo kim lou mo ned oz pia rex sue tom uma val wes xia yan zed abe bo cal dot eve fay gil'
      .split(' ')
      .filter((name) => game.groupOf(`t2_${name}`, 1, colors) === 0)
      .slice(0, 3);
    for (const [i, text] of ['Lemon sherbet', 'Taxi roof', 'Mustard jar'].entries()) {
      const name = writers[i] ?? `w${i}`;
      await game.submitClue(deps, { uid: `t2_${name}`, username: name, postId: p1 }, text);
    }
    await rollover.runRollover(deps, reddit, { source: 'menu', expectedDay: 2 });
    for (const [name, r, c] of guesses.slice(0, 3)) {
      await game.submitGuess(deps, { uid: `t2_${name}`, username: name, postId: posts.get(2) }, r - 4, c - 8);
    }
    return { deps, mod: { ...game, ...rollover, ...flair }, posts };
  };

  const send = (res: ServerResponse, status: number, body: unknown) => {
    res.statusCode = status;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(body));
  };
  const readBody = (req: IncomingMessage) =>
    new Promise<any>((resolve) => {
      let raw = '';
      req.on('data', (d) => (raw += d));
      req.on('end', () => {
        try {
          resolve(raw ? JSON.parse(raw) : {});
        } catch {
          resolve({});
        }
      });
    });

  return {
    name: 'shade-preview-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/api/')) return next();
        state ??= boot(server);
        const { deps, mod: m, posts } = await state;
        const url = new URL(req.url, 'http://x');
        const ref = new URL(req.headers.referer ?? 'http://x/');
        const as = ref.searchParams.get('as') ?? 'you';
        const day = Number(ref.searchParams.get('day')) || 2;
        const ctx = { uid: `t2_${as}`, username: as, postId: posts.get(day) ?? null };
        const path = url.pathname.replace('/api/', '');
        try {
          if (path === 'state') {
            const { latestPostId, ...s } = await m.getState(deps, ctx);
            return send(res, 200, { ...s, latestPostUrl: latestPostId ? '/game.html' : null });
          }
          if (path === 'splash') {
            return send(res, 200, { type: 'splash', ...(await m.getSplash(deps, ctx)) });
          }
          if (path === 'peek') return send(res, 200, { type: 'peek', clue2: await m.peek(deps, ctx) });
          if (path === 'guess') {
            const b = await readBody(req);
            const o = await m.submitGuess(deps, ctx, b.r, b.c, b.peeked === true);
            return send(res, 200, {
              type: 'guess',
              result: o.result,
              heatmap: o.heatmap,
              clue1: o.clue1,
              clue2: o.clue2,
              stats: o.stats,
              clueTarget: o.clueTarget,
            });
          }
          if (path === 'clue') return send(res, 200, { type: 'clue', ...(await m.submitClue(deps, ctx, (await readBody(req)).text)) });
          if (path === 'clues') return send(res, 200, { type: 'clues', ...(await m.getVoteChoices(deps, ctx)) });
          if (path === 'vote') return send(res, 200, { type: 'vote', ...(await m.submitVote(deps, ctx, (await readBody(req)).clueIds)) });
          if (path === 'history') {
            const days = await m.getHistory(deps, ctx);
            return send(res, 200, {
              type: 'history',
              days: days.map(({ postId: _, ...d }: any) => ({ ...d, url: `/game.html?day=${d.day}&as=${as}` })),
            });
          }
          if (path === 'me') {
            const flair = { on: await m.flairOn((deps as any).redis, ctx.uid), text: await m.currentFlair(deps, ctx.uid) };
            return send(res, 200, { type: 'me', ...(await m.getMe(deps, ctx)), flair });
          }
          if (path === 'flair') {
            const ops = {
              set: async (u: string, t: string) => console.log('[preview] would set flair', u, t),
              remove: async (u: string) => console.log('[preview] would remove flair', u),
            };
            return send(res, 200, { type: 'flair', ...(await m.setFlairPref(deps, ctx, (await readBody(req)).on, ops)) });
          }
          if (path === 'share') {
            const s = await m.prepareShare(deps, ctx);
            console.log('[preview] would reply to', s.pinnedCommentId, '\n' + s.text);
            return send(res, 200, { type: 'share', text: s.text, asUser: true });
          }
          if (path.startsWith('journey/')) return send(res, 200, { journeyId: null });
          return send(res, 404, { type: 'error', code: 'nope', message: 'Unknown endpoint' });
        } catch (e: any) {
          if (e?.code && e?.status) return send(res, e.status, { type: 'error', code: e.code, message: e.message });
          console.error(e);
          return send(res, 500, { type: 'error', code: 'server', message: String(e) });
        }
      });
    },
  };
}

export default defineConfig({
  root,
  plugins: [react(), tailwind(), api()],
  server: { port: 5174, strictPort: true, fs: { allow: [repo] } },
});
