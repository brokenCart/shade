import { describe, expect, it } from 'vitest';
import { crayonRank } from './ranks';

describe('crayon ranks', () => {
  it('starts at Doodler and names the next rank', () => {
    expect(crayonRank(0)).toEqual({ title: 'Doodler', next: { title: 'Sketcher', toGo: 250 } });
  });
  it('moves up exactly at each threshold', () => {
    expect(crayonRank(249).title).toBe('Doodler');
    expect(crayonRank(250)).toEqual({ title: 'Sketcher', next: { title: 'Painter', toGo: 500 } });
    expect(crayonRank(1499).next).toEqual({ title: 'Colorist', toGo: 1 });
  });
  it('has nothing above Master', () => {
    expect(crayonRank(9999)).toEqual({ title: 'Master', next: null });
  });
});
