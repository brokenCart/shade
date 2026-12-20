import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { redis } from '@devvit/web/server';
import { getCurrentDay, removeClue } from '../core/game';
import { deleteAppComment, deleteAppPost, postUrl, redditOps } from '../core/reddit';
import { deleteLatestDay, resetGame } from '../core/reset';
import { runRollover } from '../core/rollover';

export const forms = new Hono();

forms.post('/rollover-submit', async (c) => {
  const { day } = await c.req.json<{ day?: string }>();
  const expectedDay = Number(day);
  if (!Number.isInteger(expectedDay) || expectedDay < 1) return c.json<UiResponse>({ showToast: 'Enter a day number.' });
  try {
    const result = await runRollover({ redis, now: () => new Date() }, redditOps, { source: 'menu', expectedDay });
    switch (result.status) {
      case 'created':
        return c.json<UiResponse>({
          showToast: { text: `Shade #${result.day} is live.`, appearance: 'success' },
          navigateTo: postUrl(result.postId),
        });
      case 'exists':
        return c.json<UiResponse>({ showToast: `Shade #${result.day} already exists. Nothing changed.` });
      case 'busy':
        return c.json<UiResponse>({ showToast: `Shade #${result.day} is already being created.` });
      default:
        return c.json<UiResponse>({ showToast: `Skipped: ${result.reason}.` });
    }
  } catch (error) {
    console.error('[rollover:menu]', error);
    return c.json<UiResponse>({ showToast: 'Rollover failed. Check the app logs.' });
  }
});

forms.post('/remove-clue-submit', async (c) => {
  const { clueId } = await c.req.json<{ clueId?: string[] | string }>();
  const id = Array.isArray(clueId) ? clueId[0] : clueId;
  const day = await getCurrentDay(redis);
  if (!id || !day) return c.json<UiResponse>({ showToast: 'Pick a clue to remove.' });
  const removed = await removeClue(redis, day, id);
  return c.json<UiResponse>({ showToast: removed ? 'Clue and its votes removed.' : 'That clue was already gone.' });
});

/** The Shade list is read-only, so closing it does nothing. */
forms.post('/list-days-submit', (c) => c.json<UiResponse>({}));

forms.post('/delete-latest-submit', async (c) => {
  const { day } = await c.req.json<{ day?: string }>();
  try {
    const res = await deleteLatestDay(redis, { deletePost: deleteAppPost, deleteComment: deleteAppComment }, Number(day));
    if (res.status === 'changed') {
      return c.json<UiResponse>({ showToast: `Nothing deleted. The latest Shade is #${res.current}.` });
    }
    const failed = res.failed ? ' Its post or pinned comment couldn’t be deleted; check it by hand.' : '';
    return c.json<UiResponse>({
      showToast: { text: `Deleted Shade #${res.day}.${failed}`, appearance: res.failed ? 'neutral' : 'success' },
    });
  } catch (error) {
    console.error('[delete-latest]', error);
    return c.json<UiResponse>({ showToast: 'Delete failed. Check the app logs.' });
  }
});

forms.post('/reset-submit', async (c) => {
  const { confirm } = await c.req.json<{ confirm?: string }>();
  if (confirm?.trim().toLowerCase() !== 'reset') return c.json<UiResponse>({ showToast: 'Nothing deleted. Type reset to confirm.' });
  try {
    const res = await resetGame(redis, { deletePost: deleteAppPost, deleteComment: deleteAppComment }, new Date());
    const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
    const failed = res.failed ? ` ${res.failed} couldn’t be deleted; remove ${res.failed === 1 ? 'it' : 'them'} by hand.` : '';
    return c.json<UiResponse>({
      showToast: {
        text: `Deleted ${plural(res.postsDeleted, 'post')}, ${plural(res.commentsDeleted, 'pinned comment')} and all game data.${failed}`,
        appearance: res.failed ? 'neutral' : 'success',
      },
    });
  } catch (error) {
    console.error('[reset]', error);
    return c.json<UiResponse>({ showToast: 'Reset failed. Check the app logs.' });
  }
});
