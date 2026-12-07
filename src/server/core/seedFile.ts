import seedJson from '../../../seed/days.json';
import { loadSeedIntoRedis, parseSeedFile } from './seed';
import type { RedisLike } from './types';

/** Import the bundled seed/days.json into Redis (`seed:{N}`). Returns how many days were usable. */
export async function importBundledSeed(redis: RedisLike): Promise<number> {
  return loadSeedIntoRedis(redis, parseSeedFile(seedJson));
}
