import { context, reddit } from '@devvit/web/server';
import type { FlairOps, RedditOps } from './types';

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
      text: `Share your Shade #${day} result as a reply to this comment.`,
      runAs: 'APP',
    });
    await comment.distinguish(true); // distinguish + sticky
    return { commentId: comment.id };
  },
};

/** User flair in the subreddit the app is running in, set as the app (a moderator of the subreddit). */
export const flairOps: FlairOps = {
  async set(username, text) {
    const subredditName = context.subredditName;
    if (!subredditName) throw new Error('no subreddit in context');
    await reddit.setUserFlair({ subredditName, username, text });
  },
  async remove(username) {
    const subredditName = context.subredditName;
    if (!subredditName) throw new Error('no subreddit in context');
    await reddit.removeUserFlair(subredditName, username);
  },
};

function isPostId(id: string): id is `t3_${string}` {
  return id.startsWith('t3_');
}

function isCommentId(id: string): id is `t1_${string}` {
  return id.startsWith('t1_');
}

/** Delete one of the app's own posts. Its page and comments stay up as "[deleted]". */
export async function deleteAppPost(postId: string): Promise<void> {
  if (!isPostId(postId)) throw new Error(`not a post id: ${postId}`);
  const post = await reddit.getPostById(postId);
  await post.delete();
}

/** Delete one of the app's own comments. */
export async function deleteAppComment(commentId: string): Promise<void> {
  if (!isCommentId(commentId)) throw new Error(`not a comment id: ${commentId}`);
  const comment = await reddit.getCommentById(commentId);
  await comment.delete();
}

export function postUrl(postId: string): string {
  const id = postId.replace(/^t3_/, '');
  return `https://www.reddit.com/r/${context.subredditName}/comments/${id}`;
}
