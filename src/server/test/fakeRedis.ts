// Minimal in-memory stand-in for the Devvit Redis client methods Shade uses (tests only).
import type { RedisLike } from '../core/types';

type ZRangeOpts = { by: 'score' | 'lex' | 'rank'; reverse?: boolean; limit?: { offset: number; count: number } };

export function createFakeRedis() {
  const strings = new Map<string, string>();
  const hashes = new Map<string, Map<string, string>>();
  const zsets = new Map<string, Map<string, number>>();

  const h = (k: string) => {
    let m = hashes.get(k);
    if (!m) hashes.set(k, (m = new Map()));
    return m;
  };
  const z = (k: string) => {
    let m = zsets.get(k);
    if (!m) zsets.set(k, (m = new Map()));
    return m;
  };
  const sortedZ = (k: string) =>
    [...(zsets.get(k) ?? new Map<string, number>()).entries()]
      .map(([member, score]) => ({ member, score }))
      .sort((a, b) => a.score - b.score || a.member.localeCompare(b.member));

  const fake = {
    async get(k: string) {
      return strings.get(k);
    },
    async set(k: string, v: string, o?: { nx?: boolean; xx?: boolean }) {
      if (o?.nx && strings.has(k)) return '';
      if (o?.xx && !strings.has(k)) return '';
      strings.set(k, v);
      return 'OK';
    },
    async del(...keys: string[]) {
      for (const k of keys) {
        strings.delete(k);
        hashes.delete(k);
        zsets.delete(k);
      }
    },
    async incrBy(k: string, n: number) {
      const v = (Number(strings.get(k)) || 0) + n;
      strings.set(k, String(v));
      return v;
    },
    async expire() {},
    async hGet(k: string, f: string) {
      return hashes.get(k)?.get(f);
    },
    async hSet(k: string, fv: Record<string, string>) {
      const m = h(k);
      let added = 0;
      for (const [f, v] of Object.entries(fv)) {
        if (!m.has(f)) added++;
        m.set(f, v);
      }
      return added;
    },
    async hSetNX(k: string, f: string, v: string) {
      const m = h(k);
      if (m.has(f)) return 0;
      m.set(f, v);
      return 1;
    },
    async hGetAll(k: string) {
      return Object.fromEntries(hashes.get(k) ?? []);
    },
    async hMGet(k: string, fs: string[]) {
      return fs.map((f) => hashes.get(k)?.get(f) ?? null);
    },
    async hIncrBy(k: string, f: string, n: number) {
      const m = h(k);
      const v = (Number(m.get(f)) || 0) + n;
      m.set(f, String(v));
      return v;
    },
    async hDel(k: string, fs: string[]) {
      let n = 0;
      for (const f of fs) if (hashes.get(k)?.delete(f)) n++;
      return n;
    },
    async hLen(k: string) {
      return hashes.get(k)?.size ?? 0;
    },
    async zAdd(k: string, ...members: Array<{ member: string; score: number }>) {
      const m = z(k);
      let added = 0;
      for (const { member, score } of members) {
        if (!m.has(member)) added++;
        m.set(member, score);
      }
      return added;
    },
    async zIncrBy(k: string, member: string, n: number) {
      const m = z(k);
      const v = (m.get(member) ?? 0) + n;
      m.set(member, v);
      return v;
    },
    async zRange(k: string, start: number | string, stop: number | string, o?: ZRangeOpts) {
      let all = sortedZ(k);
      if (o?.by === 'score') {
        const lo = start === '-inf' ? -Infinity : Number(start);
        const hi = stop === '+inf' ? Infinity : Number(stop);
        all = all.filter((x) => x.score >= lo && x.score <= hi);
        if (o.reverse) all.reverse();
        return all;
      }
      if (o?.reverse) all.reverse();
      const s = Number(start);
      const e = Number(stop);
      return all.slice(s, e < 0 ? all.length + e + 1 : e + 1);
    },
    async zScore(k: string, member: string) {
      return zsets.get(k)?.get(member);
    },
    async zRank(k: string, member: string) {
      const i = sortedZ(k).findIndex((x) => x.member === member);
      return i < 0 ? undefined : i;
    },
    async zCard(k: string) {
      return zsets.get(k)?.size ?? 0;
    },
    async zRem(k: string, members: string[]) {
      let n = 0;
      for (const m of members) if (zsets.get(k)?.delete(m)) n++;
      return n;
    },
  };

  return { redis: fake as unknown as RedisLike, strings, hashes, zsets };
}
