import { context, reddit } from '@devvit/web/server';
import type { RedditOps } from './types';

export const redditOps: RedditOps = {
  async createDayPost({ day, clue, dateISO }) {
    const post = await reddit.submitCustomPost({
      title: `Shade #${day}`,
      entry: 'default',
      postData: { day, clue, dateISO },
      textFallback: {
        text: `Shade #${day}: today's clue is "${clue}". Open this post in the Reddit app or on new Reddit to play.`,
      },
    });
    return { postId: post.id };
  },

  async createPinnedComment({ postId, day }) {
    const comment = await reddit.submitComment({
      id: postId as `t3_${string}`,
      text: `Reply here with your Shade #${day} result 👇 Then tell us: what did the clue make you picture?`,
      runAs: 'APP',
    });
    await comment.distinguish(true); // distinguish + sticky
    return { commentId: comment.id };
  },
};

export function postUrl(postId: string): string {
  const id = postId.replace(/^t3_/, '');
  return `https://www.reddit.com/r/${context.subredditName}/comments/${id}`;
}
