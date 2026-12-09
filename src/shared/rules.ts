// Clue rules shared by the client (live validation) and server (enforcement).

export const CLUE_MAX_CHARS = 24;
export const CLUE_MAX_WORDS = 3;
export const MAX_VOTES = 2;
export const VOTE_CHOICES = 6;
/**
 * Each day has this many clue colors. Every player is given one, and one of them becomes tomorrow's answer,
 * so only about 1 in CLUE_GROUPS players has seen tomorrow's color.
 */
export const CLUE_GROUPS = 4;
/** A clue's day points are its average credit per guess, as if it had at least this many guesses. */
export const MIN_CLUE_GUESSES = 5;
/** Below this many players yesterday, today uses SMALL_AUDIENCE_GROUPS colors so each one gets enough clues to vote on. */
export const SMALL_AUDIENCE_PLAYERS = 30;
export const SMALL_AUDIENCE_GROUPS = 2;

/** How many clue colors a day gets, from how many players guessed the day before. */
export function clueGroupsFor(yesterdayPlayers: number): number {
  return yesterdayPlayers < SMALL_AUDIENCE_PLAYERS ? SMALL_AUDIENCE_GROUPS : CLUE_GROUPS;
}

export const BANNED_COLOR_WORDS = [
  'red',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
  'violet',
  'pink',
  'brown',
  'black',
  'white',
  'grey',
  'gray',
  'teal',
  'cyan',
  'magenta',
  'indigo',
  'maroon',
  'beige',
  'tan',
  'navy',
  'turquoise',
  'lime',
  'olive',
  'gold',
  'silver',
  'lavender',
  'peach',
  'coral',
  'crimson',
  'scarlet',
  'amber',
  'ochre',
  'mauve',
  'colour',
  'color',
  'hue',
  'shade',
] as const;

// Irregular "-ish"/adjective forms people reach for to dodge the rule.
const EXTRA_COLOR_FORMS = [
  'reddish',
  'redder',
  'reddest',
  'bluish',
  'blueish',
  'greenish',
  'yellowish',
  'yellowy',
  'pinkish',
  'purplish',
  'purpley',
  'brownish',
  'blackish',
  'whitish',
  'greyish',
  'grayish',
  'orangey',
  'orangish',
  'golden',
  'silvery',
  'colours',
  'colors',
  'coloured',
  'colored',
  'colourful',
  'colorful',
  'hues',
  'shades',
];

const BANNED_SET: ReadonlySet<string> = new Set([...BANNED_COLOR_WORDS.flatMap((w) => [w, `${w}s`, `${w}es`]), ...EXTRA_COLOR_FORMS]);

// Profanity / slur list, ROT13-encoded so the source stays readable. Whole-word matches
// only (avoids the Scunthorpe problem); SLUR_STEMS also match inside words.
const rot13 = (s: string) => s.replace(/[a-z]/g, (ch) => String.fromCharCode(((ch.charCodeAt(0) - 97 + 13) % 26) + 97));

const PROFANITY: ReadonlySet<string> = new Set(
  [
    'shpx',
    'shpxf',
    'shpxvat',
    'shpxre',
    'zbgureshpxre',
    'fuvg',
    'fuvgf',
    'fuvggl',
    'ohyyfuvg',
    'nff',
    'nffubyr',
    'nffrf',
    'ovgpu',
    'ovgpurf',
    'phag',
    'phagf',
    'qvpx',
    'qvpxf',
    'pbpx',
    'pbpxf',
    'chffl',
    'jnaxre',
    'jnax',
    'gjng',
    'cvff',
    'cvffrq',
    'fyhg',
    'juber',
    'onfgneq',
    'gvgf',
    'obbof',
    'phz',
    'wvmm',
    'cbea',
    'encr',
    'encvfg',
    'xvyy lbhefrys',
    'xlf',
  ].map(rot13)
);

const SLUR_STEMS: readonly string[] = [
  'avttre',
  'avttn',
  'snttbg',
  'snt',
  'erggneq',
  'xvxr',
  'fcvp',
  'puvax',
  'jrgonpx',
  'gennaal',
  'qlxr',
  'tbbx',
  'pbba',
  'jbt',
  'fcnm',
].map(rot13);

export type ClueCheck = { ok: true; text: string } | { ok: false; code: ClueErrorCode; message: string };

export type ClueErrorCode = 'empty' | 'too_long' | 'too_many_words' | 'bad_chars' | 'link' | 'color_word' | 'profanity';

export const CLUE_ERROR_MESSAGES: Record<ClueErrorCode, string> = {
  empty: 'Write a clue first.',
  too_long: `Keep it to ${CLUE_MAX_CHARS} characters.`,
  too_many_words: `${CLUE_MAX_WORDS} words max.`,
  bad_chars: 'Letters, spaces and basic punctuation only.',
  link: 'No links or mentions.',
  color_word: 'No color words.',
  profanity: 'That word isn’t allowed.',
};

/** Collapse whitespace and normalize curly quotes. */
export function normalizeClue(raw: string): string {
  return raw.replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
}

/** Lower-cased words with surrounding punctuation stripped (keeps inner apostrophes/hyphens split). */
export function clueWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[\s\-–]+/)
    .map((w) => w.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, ''))
    .flatMap((w) => [w, ...(w.includes("'") ? [w.split("'")[0] ?? ''] : [])])
    .filter(Boolean);
}

export function findColorWord(text: string): string | null {
  for (const w of clueWords(text)) if (BANNED_SET.has(w)) return w;
  return null;
}

export function hasProfanity(text: string): boolean {
  const words = clueWords(text);
  if (words.some((w) => PROFANITY.has(w))) return true;
  if (PROFANITY.has(words.join(' '))) return true;
  const squashed = text.toLowerCase().replace(/[^\p{L}]/gu, '');
  return SLUR_STEMS.some((stem) => (stem.length <= 4 ? words.some((w) => w === stem || w === `${stem}s`) : squashed.includes(stem)));
}

export function validateClue(raw: string): ClueCheck {
  const text = normalizeClue(raw);
  const fail = (code: ClueErrorCode): ClueCheck => ({ ok: false, code, message: CLUE_ERROR_MESSAGES[code] });

  if (!text) return fail('empty');
  if (text.length > CLUE_MAX_CHARS) return fail('too_long');
  if (/https?:|www\.|\.(com|net|org|io|gg|ly)\b|\bu\/|\br\/|@/i.test(text)) return fail('link');
  if (!/^[\p{L}][\p{L}\p{M} '.,!?&-]*$/u.test(text)) return fail('bad_chars');
  if (text.split(' ').length > CLUE_MAX_WORDS) return fail('too_many_words');
  if (findColorWord(text)) return fail('color_word');
  if (hasProfanity(text)) return fail('profanity');
  return { ok: true, text };
}
