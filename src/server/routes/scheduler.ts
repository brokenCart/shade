import { Hono } from 'hono';
import { redis, type TaskRequest, type TaskResponse } from '@devvit/web/server';
import { redditOps } from '../core/reddit';
import { runRollover } from '../core/rollover';

export const scheduler = new Hono();

/** Cron `0 0 * * *` (UTC): create the next Shade. Safe to fire more than once. */
scheduler.post('/daily-rollover', async (c) => {
  await c.req.json<TaskRequest>();
  try {
    const result = await runRollover({ redis, now: () => new Date() }, redditOps, { source: 'cron' });
    console.log('[rollover:cron]', JSON.stringify(result));
  } catch (error) {
    console.error('[rollover:cron] failed', error);
  }
  return c.json<TaskResponse>({}, 200);
});
