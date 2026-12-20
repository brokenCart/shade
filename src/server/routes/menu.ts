import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { reddit, redis } from '@devvit/web/server';
import { getCurrentDay, getDay, listCluesForMod, listDaysForMod } from '../core/game';
import { K } from '../core/keys';

export const menu = new Hono();

const isPostId = (id: string): id is `t3_${string}` => id.startsWith('t3_');

/** Moderator: create the next day now (asks for confirmation of the exact day number). */
menu.post('/rollover-now', async (c) => {
  const next = (await getCurrentDay(redis)) + 1;
  return c.json<UiResponse>({
    showForm: {
      name: 'rolloverForm',
      form: {
        title: `Create Shade #${next} now?`,
        description:
          'Runs the daily rollover immediately: picks the winning clues, posts the new day and pins its results comment. Submitting the same day twice does nothing extra.',
        acceptLabel: `Create Shade #${next}`,
        fields: [{ name: 'day', label: 'Day to create', type: 'string', defaultValue: String(next), required: true }],
      },
    },
  });
});

/** Moderator: remove a clue from today's clue round (and its votes). */
menu.post('/remove-clue', async (c) => {
  const day = await getCurrentDay(redis);
  const clues = day ? await listCluesForMod(redis, day) : [];
  if (!clues.length) return c.json<UiResponse>({ showToast: 'No player clues to moderate today.' });
  return c.json<UiResponse>({
    showForm: {
      name: 'removeClueForm',
      form: {
        title: `Remove a clue from Shade #${day}`,
        acceptLabel: 'Remove clue',
        fields: [
          {
            name: 'clueId',
            label: 'Clue',
            type: 'select',
            required: true,
            options: clues.map((x) => ({ label: x.label.slice(0, 120), value: x.id })),
          },
        ],
      },
    },
  });
});

/** Moderator: re-import seed/days.json from the current app version. */
menu.post('/reload-seed', async (c) => {
  const { importBundledSeed } = await import('../core/seedFile');
  const n = await importBundledSeed(redis);
  return c.json<UiResponse>({ showToast: n ? `Loaded ${n} seed days.` : 'The seed file has no usable days.' });
});

/** Moderator: today's funnel counts (Redis fallback for Journeys). */
menu.post('/funnel', async (c) => {
  const day = await getCurrentDay(redis);
  const f = (await redis.hGetAll(K.funnel(day))) ?? {};
  const steps = ['splash_open', 'guess_locked', 'clue_submitted', 'vote_cast', 'share_tapped'];
  return c.json<UiResponse>({ showToast: `#${day} ` + steps.map((s) => `${s.split('_')[0]} ${f[s] ?? 0}`).join(' · ') });
});

/** Moderator: when each Shade went up (its stored date, the previous date streaks count from, and its post time). */
menu.post('/list-days', async (c) => {
  const days = await listDaysForMod(redis, await getCurrentDay(redis));
  if (!days.length) return c.json<UiResponse>({ showToast: 'There are no Shade days yet.' });
  const posted = await Promise.all(
    days.map(async (d) => {
      if (!d.postId || !isPostId(d.postId)) return 'no post';
      try {
        const post = await reddit.getPostById(d.postId);
        return `posted ${post.createdAt.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
      } catch {
        return 'post not found';
      }
    })
  );
  const details = days.map(
    (d, i) => `date ${d.dateISO ?? 'none'} · prevDate ${d.prevDate === null ? 'not saved' : d.prevDate || '(first)'} · ${posted[i]}`
  );
  console.log(`[list-days]\n${days.map((d, i) => `#${d.day} · ${details[i]}`).join('\n')}`);
  return c.json<UiResponse>({
    showForm: {
      name: 'listDaysForm',
      form: {
        title: `Shades #1 to #${days.length}`,
        acceptLabel: 'Close',
        // One field per Shade: a disabled paragraph field only shows its first line.
        fields: days.map((d, i) => ({
          name: `day${d.day}`,
          label: `Shade #${d.day}`,
          type: 'string',
          defaultValue: details[i],
          disabled: true,
        })),
      },
    },
  });
});

/** Moderator: delete only the latest Shade (shows its number and clue first). */
menu.post('/delete-latest', async (c) => {
  const day = await getCurrentDay(redis);
  if (!day) return c.json<UiResponse>({ showToast: 'There are no Shade days to delete.' });
  const [{ clue1 }, players] = await Promise.all([getDay(redis, day), redis.hLen(K.guesses(day))]);
  return c.json<UiResponse>({
    showForm: {
      name: 'deleteLatestForm',
      form: {
        title: `Delete Shade #${day}?`,
        description: `Its clue is “${clue1 ?? ''}” and ${players} player${players === 1 ? ' has' : 's have'} guessed. Deletes its post, pinned comment, clues and votes, and takes its guesses out of scores, streaks and palettes. This can’t be undone. The next rollover creates Shade #${day} again.`,
        acceptLabel: `Delete Shade #${day}`,
        fields: [{ name: 'day', label: 'Shade to delete', type: 'string', defaultValue: String(day), required: true }],
      },
    },
  });
});

/** Moderator: delete every Shade post and all game data (asks the mod to type "reset"). */
menu.post('/reset', async (c) => {
  const day = await getCurrentDay(redis);
  if (!day) return c.json<UiResponse>({ showToast: 'There are no Shade days to delete.' });
  return c.json<UiResponse>({
    showForm: {
      name: 'resetForm',
      form: {
        title: `Delete Shade #1 to #${day}?`,
        description:
          'Deletes every Shade post and its pinned comment, and all scores, streaks, palettes, clues and votes. This can’t be undone. The seed stays. The next rollover creates Shade #1.',
        acceptLabel: 'Delete everything',
        fields: [{ name: 'confirm', label: 'Type reset to confirm', type: 'string', required: true }],
      },
    },
  });
});
