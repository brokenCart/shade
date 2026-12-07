// Devvit Journeys (server-side). Events only flow once Reddit allowlists the app; until then
// receipts say DENIED_NOT_ALLOWLISTED / DENIED_PLAYTEST, and the Redis funnel (funnel:{N}) is
// the source of truth for the demo. Every call is best-effort and never breaks gameplay.
import { telemetry } from '@devvit/analytics/server/reddit';

export const JOURNEY_HEADER = 'x-devvit-journey-id';

function logReceipt(event: string, receipt: { status: string; message: string } | undefined) {
  if (receipt && receipt.status !== 'JOURNEY_RECEIPT_VALID') {
    console.log(`[journeys] ${event}: ${receipt.status}`);
  }
}

export async function startJourney(): Promise<string | null> {
  try {
    const res = await telemetry.startJourney();
    logReceipt('start', res.receipt);
    return res.journeyId || null;
  } catch (e) {
    console.warn('[journeys] start failed', e);
    return null;
  }
}

export async function appReady(): Promise<void> {
  try {
    logReceipt('appReady', (await telemetry.appReady()).receipt);
  } catch (e) {
    console.warn('[journeys] appReady failed', e);
  }
}

/** Guess locked in = the daily puzzle is complete. Streak rides along as action details. */
export async function endDailyJourney(journeyId: string | undefined, score: number, streak: number): Promise<void> {
  if (!journeyId) return;
  try {
    await telemetry.journeyProgress({ journeyId, progress: 1, action: 'guess_locked', actionDetails: `streak:${streak}` });
    const res = await telemetry.endJourney({ journeyId, complete: true, game: { win: score >= 80, score } });
    logReceipt('end', res.receipt);
  } catch (e) {
    console.warn('[journeys] end failed', e);
  }
}

/** Post-completion funnel steps (clue_submitted, vote_cast, share_tapped). */
export async function journeyStep(journeyId: string | undefined, action: string, details = ''): Promise<void> {
  if (!journeyId) return;
  try {
    logReceipt(action, (await telemetry.journeyInteraction({ journeyId, action, actionDetails: details })).receipt);
  } catch (e) {
    console.warn(`[journeys] ${action} failed`, e);
  }
}
