import { describe, expect, it } from 'vitest';
import { findColorWord, hasProfanity, validateClue } from './rules';

const code = (s: string) => {
  const r = validateClue(s);
  return r.ok ? 'ok' : r.code;
};

describe('validateClue', () => {
  it('accepts good clues', () => {
    for (const s of ['Old swimming pool', 'Ripe banana', 'Wet cement', "Grandma's sofa", 'Sunset!', 'Crème brûlée'])
      expect(code(s)).toBe('ok');
  });

  it('normalizes whitespace', () => {
    const r = validateClue('  old   swimming\tpool ');
    expect(r).toEqual({ ok: true, text: 'old swimming pool' });
  });

  it('rejects empty, long and wordy clues', () => {
    expect(code('   ')).toBe('empty');
    expect(code('a'.repeat(25))).toBe('too_long');
    expect(code('a'.repeat(24))).toBe('ok');
    expect(code('one two three four')).toBe('too_many_words');
  });

  it('rejects emoji, digits and odd characters', () => {
    expect(code('sky 🌊')).toBe('bad_chars');
    expect(code('route 66')).toBe('bad_chars');
    expect(code('#tbt')).toBe('bad_chars');
  });

  it('rejects links and mentions', () => {
    expect(code('www.site.com')).toBe('link');
    expect(code('u/spez')).toBe('link');
    expect(code('r/aww')).toBe('link');
    expect(code('@someone')).toBe('link');
  });

  it('rejects color words case-insensitively, with plurals and -ish forms', () => {
    for (const s of ['blue', 'BLUE sky', 'Reds', 'peaches', 'bluish sea', 'golden hour', "Navy's coat", 'sea-green'])
      expect(code(s)).toBe('color_word');
  });

  it('does not over-match words that merely contain a color', () => {
    for (const s of ['Bored teen', 'Tangerine', 'Redwood bark', 'Goldfish', 'Shadow', 'Tank'])
      expect(code(s)).toBe('ok');
  });

  it('reports which color word was found', () => {
    expect(findColorWord('Mint and Teal')).toBe('teal');
  });

  it('rejects profanity without the Scunthorpe problem', () => {
    expect(hasProfanity('holy shit')).toBe(true);
    expect(hasProfanity('Scunthorpe')).toBe(false);
    expect(hasProfanity('Raccoon fur')).toBe(false);
    expect(hasProfanity('Spice market')).toBe(false);
    expect(code('fuck it')).toBe('profanity');
  });
});
