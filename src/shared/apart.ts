// Compares two words that are easy to mix up: where they differ on paper, and whether they differ by ear.

/** For each letter or character of both words, whether the other word lacks it there. */
export function differs(a: string, b: string): [boolean[], boolean[]] {
  const [x, y] = [[...a.normalize('NFC')], [...b.normalize('NFC')]];
  // The longest run of letters they share, in order.
  const best = Array.from({ length: x.length + 1 }, () => Array<number>(y.length + 1).fill(0));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) best[i][j] = x[i] === y[j] ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1]);
  const [left, right] = [x.map(() => true), y.map(() => true)];
  for (let i = 0, j = 0; i < x.length && j < y.length; ) {
    if (x[i] === y[j]) (left[i++] = false), (right[j++] = false);
    else if (best[i + 1][j] >= best[i][j + 1]) i++;
    else j++;
  }
  return [left, right];
}

const CARON = '\u030c';

/** Two third tones in a row sound like a second and a third, so 起码 and 骑马 are one sound. */
function tones(reading: string): string {
  const s = reading.normalize('NFD').toLowerCase().replace(/[\s'’-]/g, '');
  const marks = [...s.matchAll(/[\u0300\u0301\u0304\u030c]/g)];
  return [...s].map((c, i) => (c === CARON && marks.find((m) => m.index > i)?.[0] === CARON ? '\u0301' : c)).join('');
}

const SOFT = '(?=[eiyEY])';
const SOUNDED = '(?![aeiouyEOYwnm_])'; // After n or m: the vowel before it is nasal only if none follows.
const FRENCH: [RegExp, string][] = ([
  ['œ', 'oe'], ['[éèêë]', 'E'], ['[ïî]', 'i'], ['[ûùü]', 'u'], ['[âà]', 'a'], ['ô', 'O'],
  ['(?<=[aeiouyEO])s(?=[aeiouyEO])', 'z'], ['ç', 's'], ['[^a-zEO]', ''],
  ['ch', 'S'], ['ph', 'f'], ['h', ''], [`sc${SOFT}|c${SOFT}`, 's'], [`g${SOFT}`, 'j'], ['gu(?=[eiyE])', 'g'], ['qu?|ck|c', 'k'],
  // The end of a word is silent, except for a consonant before a mute e.
  ['^([^aeiou]{1,2}|i)er$', '$1Er'], ['(?<=.)(?:er|ez)$', 'E'], ['(?<=.{3})ent$', '_'], ['(?<=..|^[aeiouE])es?$', '_'], ['(?<=.)[sxtdzpg]+$', ''], ['p(?=t)', ''],
  ['eau|au', 'O'], ['oeu|eu|oe', 'Y'], ['ou', 'w'], ['oi', 'wa'],
  [`(?:ai|ei|i|y|u)[nm]${SOUNDED}`, '5'], [`[ae][nm]${SOUNDED}`, '3'], [`o[nm]${SOUNDED}`, '4'], ['_', ''],
  ['ai|ei|ay|ey', 'E'], ['O', 'o'], ['[EY]', 'e'], ['y', 'i'], ['(.)\\1+', '$1'],
] as const).map(([from, to]) => [new RegExp(from, 'g'), to]);

/** A rough French pronunciation. It rather takes two sounds for one than one for two. */
const french = (word: string) => FRENCH.reduce((s, [from, to]) => s.replace(from, to), word.toLowerCase().normalize('NFC'));

/** Spelling without the differences that many languages do not pronounce. */
const loose = (word: string) => word.toLowerCase().normalize('NFD').replace(/[^\p{L}]/gu, '').replace(/h/g, '').replace(/v/g, 'b').replace(/[zc]/g, 's').replace(/y/g, 'i').replace(/d/g, 't').replace(/g/g, 'k');

/** Whether two words may sound the same, so that nobody could tell them apart by ear. When unsure the answer is yes. */
export function soundsSame(a: { term: string; reading: string }, b: { term: string; reading: string }, code: string): boolean {
  if (a.reading && b.reading) return tones(a.reading) === tones(b.reading);
  if (code === 'fr') return french(a.term) === french(b.term);
  // English spelling says too little about the sound, and so do scripts that need a reading.
  return code === 'en' || !/\p{Script=Latin}/u.test(a.term) || loose(a.term) === loose(b.term);
}
