import { CLUE_GROUPS } from '../../shared/rules';
import { groupOf } from '../core/game';

/** Test player names whose uid (`t2_<name>`) is given clue color `group` on `day`. */
export function namesIn(group: number, day: number, count: number, prefix = 'p'): string[] {
  const out: string[] = [];
  for (let i = 0; out.length < count; i++) {
    const name = `${prefix}${i}`;
    if (groupOf(`t2_${name}`, day, CLUE_GROUPS) === group) out.push(name);
  }
  return out;
}
