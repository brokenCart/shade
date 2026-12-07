import { Hono, type Context as HonoContext } from 'hono';
import { context, reddit, redis } from '@devvit/web/server';
import type {
  ClueResponse,
  CluesResponse,
  ErrorResponse,
  FlairResponse,
  HistoryResponse,
  GuessResponse,
  MeResponse,
  PeekResponse,
  ResultsResponse,
  ShareResponse,
  SplashResponse,
  StateResponse,
  VoteResponse,
} from '../../shared/api';
import {
  funnel,
  GameError,
  getHistory,
  getMe,
  getResults,
  getSplash,
  getState,
  getVoteChoices,
  peek,
  prepareShare,
  submitClue,
  submitGuess,
  submitVote,
  undoShare,
  type Ctx,
} from '../core/game';
import { appReady, endDailyJourney, JOURNEY_HEADER, journeyStep, startJourney } from '../core/journeys';
import { flairOps, postUrl } from '../core/reddit';
import { currentFlair, flairOn, refreshFlair, setFlairPref } from '../core/flair';
import type { Deps } from '../core/types';

export const api = new Hono();

const deps: Deps = { redis, now: () => new Date() };

/** Identity always comes from the Devvit request context, never from the client. */
async function ctx(): Promise<Ctx> {
  const uid = context.userId ?? null;
  let username = context.username ?? null;
  if (uid && !username) username = (await reddit.getCurrentUsername()) ?? null;
  return { uid, username, postId: context.postId ?? null };
}

async function body<T>(c: HonoContext): Promise<Partial<T>> {
  try {
    return (await c.req.json<T>()) ?? {};
  } catch {
    return {};
  }
}

function fail(c: HonoContext, e: unknown) {
  if (e instanceof GameError) {
    return c.json<ErrorResponse>({ type: 'error', code: e.code, message: e.message }, e.status);
  }
  console.error('[api]', e);
  return c.json<ErrorResponse>({ type: 'error', code: 'server', message: 'Something went wrong. Try again.' }, 500);
}

api.get('/splash', async (c) => {
  try {
    // No username lookup: the feed preview should stay fast.
    const splashCtx: Ctx = { uid: context.userId ?? null, username: null, postId: context.postId ?? null };
    return c.json<SplashResponse>({ type: 'splash', ...(await getSplash(deps, splashCtx)) });
  } catch (e) {
    return fail(c, e);
  }
});

api.get('/state', async (c) => {
  try {
    const { latestPostId, ...state } = await getState(deps, await ctx());
    return c.json<StateResponse>({ ...state, latestPostUrl: latestPostId ? postUrl(latestPostId) : null });
  } catch (e) {
    return fail(c, e);
  }
});

api.post('/journey/start', async (c) => {
  return c.json({ journeyId: await startJourney() });
});

api.post('/journey/ready', async (c) => {
  await appReady();
  return c.json({ ok: true });
});

api.post('/peek', async (c) => {
  try {
    return c.json<PeekResponse>({ type: 'peek', clue2: await peek(deps, await ctx()) });
  } catch (e) {
    return fail(c, e);
  }
});

api.post('/guess', async (c) => {
  try {
    const { r, c: col, peeked } = await body<{ r: number; c: number; peeked: boolean }>(c);
    const guessCtx = await ctx();
    const out = await submitGuess(deps, guessCtx, r, col, peeked === true);
    if (out.firstTime) {
      await endDailyJourney(c.req.header(JOURNEY_HEADER), out.result.score, out.stats.streak);
      await refreshFlair(deps, guessCtx, flairOps);
    }
    return c.json<GuessResponse>({
      type: 'guess',
      result: out.result,
      heatmap: out.heatmap,
      clue1: out.clue1,
      clue2: out.result.peeked || !out.result.archive ? out.clue2 : null,
      stats: out.stats,
      clueTarget: out.clueTarget,
    });
  } catch (e) {
    return fail(c, e);
  }
});

api.post('/clue', async (c) => {
  try {
    const { text } = await body<{ text: string }>(c);
    const out = await submitClue(deps, await ctx(), text);
    await journeyStep(c.req.header(JOURNEY_HEADER), 'clue_submitted');
    return c.json<ClueResponse>({ type: 'clue', text: out.text });
  } catch (e) {
    return fail(c, e);
  }
});

api.get('/clues', async (c) => {
  try {
    return c.json<CluesResponse>({ type: 'clues', ...(await getVoteChoices(deps, await ctx())) });
  } catch (e) {
    return fail(c, e);
  }
});

api.post('/vote', async (c) => {
  try {
    const { clueIds } = await body<{ clueIds: string[] }>(c);
    const out = await submitVote(deps, await ctx(), clueIds);
    await journeyStep(c.req.header(JOURNEY_HEADER), 'vote_cast', String(out.votedIds.length));
    return c.json<VoteResponse>({ type: 'vote', ...out });
  } catch (e) {
    return fail(c, e);
  }
});

api.get('/results/:n', async (c) => {
  try {
    return c.json<ResultsResponse>({ type: 'results', ...(await getResults(deps, Number(c.req.param('n')))) });
  } catch (e) {
    return fail(c, e);
  }
});

api.get('/me', async (c) => {
  try {
    const meCtx = await ctx();
    const me = await getMe(deps, meCtx);
    const flair = meCtx.uid ? { on: await flairOn(redis, meCtx.uid), text: await currentFlair(deps, meCtx.uid) } : null;
    return c.json<MeResponse>({ type: 'me', ...me, flair });
  } catch (e) {
    return fail(c, e);
  }
});

/** Explicit tap only: turns the player's own streak flair on or off. */
api.post('/flair', async (c) => {
  try {
    const { on } = await body<{ on: boolean }>(c);
    return c.json<FlairResponse>({ type: 'flair', ...(await setFlairPref(deps, await ctx(), on, flairOps)) });
  } catch (e) {
    return fail(c, e);
  }
});

api.get('/history', async (c) => {
  try {
    const days = await getHistory(deps, await ctx());
    return c.json<HistoryResponse>({ type: 'history', days: days.map(({ postId, ...d }) => ({ ...d, url: postUrl(postId) })) });
  } catch (e) {
    return fail(c, e);
  }
});

/** Explicit tap only: posts the score as the player, replying to the pinned results comment. */
api.post('/share', async (c) => {
  const who = await ctx();
  let prepared: Awaited<ReturnType<typeof prepareShare>> | null = null;
  try {
    prepared = await prepareShare(deps, who);
    const comment = await reddit.submitComment({
      id: prepared.pinnedCommentId as `t1_${string}`,
      text: prepared.text,
      runAs: 'USER',
    });
    await funnel(redis, prepared.day, 'share_tapped');
    await journeyStep(c.req.header(JOURNEY_HEADER), 'share_tapped');
    const asUser = Boolean(who.username) && comment.authorName?.toLowerCase() === who.username?.toLowerCase();
    return c.json<ShareResponse>({ type: 'share', text: prepared.text, asUser });
  } catch (e) {
    if (prepared && who.uid) await undoShare(redis, prepared.day, who.uid);
    return fail(c, e);
  }
});
