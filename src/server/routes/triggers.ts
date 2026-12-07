import { Hono } from 'hono';
import type { OnAppInstallRequest, OnAppUpgradeRequest, TriggerResponse } from '@devvit/web/shared';
import { redis } from '@devvit/web/server';
import { redditOps } from '../core/reddit';
import { runRollover } from '../core/rollover';
import { importBundledSeed } from '../core/seedFile';

export const triggers = new Hono();
const deps = { redis, now: () => new Date() };

/** Fresh install: import the seed and create Shade #1 with its pinned comment right away. */
triggers.post('/on-app-install', async (c) => {
  try {
    await c.req.json<OnAppInstallRequest>();
    const seeded = await importBundledSeed(redis);
    const result = await runRollover(deps, redditOps, { source: 'install' });
    return c.json<TriggerResponse>({ status: 'success', message: `seed days: ${seeded}; rollover: ${result.status} #${result.day}` });
  } catch (error) {
    console.error('[install]', error);
    return c.json<TriggerResponse>({ status: 'error', message: 'Failed to set up Shade' }, 400);
  }
});

/** New version: re-import the seed (so edits to seed/days.json ship with an upload). */
triggers.post('/on-app-upgrade', async (c) => {
  try {
    await c.req.json<OnAppUpgradeRequest>();
    const seeded = await importBundledSeed(redis);
    const result = await runRollover(deps, redditOps, { source: 'install' });
    return c.json<TriggerResponse>({ status: 'success', message: `seed days: ${seeded}; rollover: ${result.status}` });
  } catch (error) {
    console.error('[upgrade]', error);
    return c.json<TriggerResponse>({ status: 'error', message: 'Failed to upgrade Shade' }, 400);
  }
});
