import { pinyin } from './pinyin.ts';
import { melody, STEP, type Melody } from './pitch.ts';

// Compares the tones of a spoken Chinese word with the right ones. Only the
// melody of the voice is used, so it works for a word the speech recognition
// has already accepted, and says nothing about its consonants and vowels.

const POINTS = 7;

export type Tone = 1 | 2 | 3 | 4 | 5;

/** A syllable with the tone it is said with, which can differ from the one it is written with. */
export interface Target {
  syllable: string;
  tone: Tone;
  /** Everything that counts as right. */
  takes: Tone[];
}

const MARKS = ['\u0304', '\u0301', '\u030c', '\u0300'];

/** The syllables of a word as they are said, or null for anything this cannot judge. */
export function targets(term: string, reading: string): Target[] | null {
  const chars = [...term];
  if (!/^\p{Script=Han}{1,4}$/u.test(term)) return null;
  // 哪儿 is one syllable, and 女儿 is two.
  const fits = (parts: string[]) => parts.length === chars.length || (chars.at(-1) === '儿' && parts.length === chars.length - 1);
  let parts = reading.trim().toLowerCase().split(/[\s'’]+/).filter(Boolean);
  if (!fits(parts)) parts = pinyin(term, { type: 'array' });
  if (!fits(parts) || parts.some((p) => !/^\p{L}+$/u.test(p.normalize('NFC')))) return null;
  const written = parts.map((p) => (([...p.normalize('NFD')].map((c) => MARKS.indexOf(c) + 1).find((t) => t > 0) ?? 5) as Tone));
  const thirds = (i: number) => written[i] === 3 && written[i + 1] === 3;
  return parts.map((syllable, i) => {
    const next = written[i + 1];
    const only = (tone: Tone, ...also: Tone[]): Target => ({ syllable, tone, takes: [tone, ...also] });
    if (!next) return only(written[i]);
    if (chars[i] === '不' && next === 4) return only(2);
    // 一 keeps its own tone in numbers and dates.
    if (chars[i] === '一' && written[i] === 1 && !/[第十]/.test(chars[i - 1] ?? '') && !/[月号日二三四五六七八九十]/.test(chars[i + 1])) return only(next >= 4 ? 2 : 4, 1);
    // Of two third tones the first is said as a second. In a longer row it depends on the speaker.
    if (thirds(i)) return thirds(i + 1) || thirds(i - 1) ? only(2, 3) : only(2);
    return only(written[i]);
  });
}

/** One syllable of a recording. */
interface Piece {
  from: number;
  to: number;
  /** The melody in POINTS steps, in semitones, or null where too little voice was found. */
  shape: number[] | null;
  /** How long the voice lasts, in seconds. */
  length: number;
}

/** Consonants that carry the melody on, so there is no gap before them. */
const HUMMED = /^(m|n|l|r|y|w|[aeo])/;

/** Cuts a word into its syllables. Their number and first letters are known, so only the places are looked for. */
function pieces(m: Melody, syllables: string[]): Piece[] | null {
  const voiced = m.pitch.map((p) => !Number.isNaN(p));
  const strong = m.loud.map((l, i) => l > -25 && voiced[i]);
  let first = strong.indexOf(true);
  let last = strong.lastIndexOf(true);
  if (first < 0) return null;
  while (first > 0 && voiced[first - 1]) first--;
  while (last + 1 < voiced.length && voiced[last + 1]) last++;
  const n = syllables.length;
  const size = last - first + 1;
  if (size < n * 6) return null;
  const smooth = (i: number) => (m.loud[Math.max(first, i - 1)] + m.loud[i] + m.loud[Math.min(last, i + 1)]) / 3;
  // How much a place looks like the start of this syllable.
  const gap = (i: number, k: number) => {
    const around = Math.max(...m.loud.slice(Math.max(first, i - 14), i)) + Math.max(...m.loud.slice(i, Math.min(last + 1, i + 15)));
    const dip = Math.min(20, around / 2 - smooth(i));
    return HUMMED.test(syllables[k]) ? dip * 0.1 - (voiced[i] ? 0 : 0.4) : dip * 0.1 + (voiced[i] ? 0 : 1);
  };
  const even = size / n;
  let rows: { cost: number; cuts: number[] }[] = [{ cost: 0, cuts: [first] }];
  for (let k = 1; k <= n; k++) {
    const next: typeof rows = [];
    for (let i = k === n ? last + 1 : first + 1; i <= (k === n ? last + 1 : last); i++) {
      let best: (typeof rows)[number] | null = null;
      for (const r of rows) {
        const long = i - r.cuts.at(-1)!;
        if (long < 6) continue;
        const cost = r.cost + 2.5 * Math.log(long / even) ** 2;
        if (!best || cost < best.cost) best = { cost, cuts: r.cuts };
      }
      if (best) next.push({ cost: best.cost - (k < n ? gap(i, k) : 0), cuts: [...best.cuts, i] });
    }
    rows = next;
  }
  if (!rows.length) return null;
  const { cuts } = rows[0];
  return syllables.map((_, k) => piece(m, cuts[k], cuts[k + 1]));
}

function piece(m: Melody, from: number, to: number): Piece {
  const top = Math.max(...m.loud.slice(from, to));
  const at: number[] = [];
  for (let i = from; i < to; i++) if (!Number.isNaN(m.pitch[i]) && m.loud[i] > top - 22) at.push(i);
  if (at.length < 6) return { from, to, shape: null, length: at.length * STEP };
  // A consonant pulls the first moments of a syllable, and the last ones belong to the next.
  const own = at.slice(Math.floor(at.length * 0.1), Math.ceil(at.length * 0.97));
  const shape = Array.from({ length: POINTS }, (_, k) => {
    const mid = ((k + 0.5) / POINTS) * own.length;
    const near = own.slice(Math.max(0, Math.floor(mid - own.length / POINTS / 2)), Math.max(1, Math.ceil(mid + own.length / POINTS / 2))).map((i) => m.pitch[i]).sort((a, b) => a - b);
    return near[near.length >> 1];
  });
  return { from, to, shape, length: at.length * STEP };
}

// What each tone looks like: one row of weights for each, on the numbers from
// `traits`. They were fitted to recordings of native speakers: short phrases by
// 85 people from AISHELL-3 (Apache 2.0) and 426 single syllables. On recordings
// it was not fitted to, a wrong tone is noticed about 80% of the time in a single
// syllable and 40% in a longer word, and a right one is taken for wrong 2% and 5%
// of the time. Staying silent is the lesser mistake.
const ALONE = [
  [0.11, -1.04, 1.39, -0.04, 3.14, -0.22, 0.67],
  [-0.37, 3.11, 0.82, 0.86, 0.62, 0.23, -1.05],
  [-0.01, -0.5, -2.78, -0.57, -1.65, -0.41, 0.33],
  [0.27, -1.58, 0.56, -0.25, -2.11, 0.4, 0.05],
];
const TOGETHER = [
  [0.52, 0.59, -0.23, 0.05, 1.28, 0.01, -0.23, 0.96, -0.3, -0.3, -0.16, 0.24, 0.39, 0.45, -0.98, -0.06],
  [0.74, 2.17, 1.14, 0.58, 0.93, -0.13, -0.63, -0.85, 0.17, -0.11, -0.75, 0.26, -0.26, -0.62, 0.48, 0.11],
  [-0.78, -0.79, -0.12, -0.32, -1.14, -0.39, 0.33, -0.56, 0.29, 0.33, 0.49, -0.78, -0.42, -0.21, 1.34, 0.25],
  [-0.48, -1.97, -0.79, -0.31, -1.07, 0.51, 0.53, 0.45, -0.15, 0.08, 0.42, 0.27, 0.3, 0.38, -0.84, -0.3],
];
/** How many times likelier another tone must be before the app says so. */
const SURE = { alone: 4, together: 10 };
const CLEAR = 2; // Up to here the right tone is as good as any.

const mean = (a: number[]) => a.reduce((n, v) => n + v, 0) / a.length;

function traits(all: Piece[], i: number): number[] {
  const s = all[i].shape!;
  const rise = (s[5] + s[6] - s[0] - s[1]) / 2;
  const long = Math.log(all[i].length / 0.22);
  // How slowly someone speaks says little, so it counts only so far.
  const own = (length: number) => [1, rise / 4, mean(s.slice(2, 5)) / 3 - (s[0] + s[1] + s[5] + s[6]) / 12, (mean(s.slice(4)) - mean(s.slice(2, 4))) / 3, length, (s[1] - s[0]) / 3, (rise * Math.abs(rise)) / 16];
  if (all.length === 1) return own(Math.max(-0.5, Math.min(0.5, long)));
  const heights = all.flatMap((p) => p.shape!);
  const level = (mean(s) - (Math.max(...heights) + Math.min(...heights)) / 2) / 3;
  const before = all[i - 1]?.shape;
  const after = all[i + 1]?.shape;
  return [
    ...own(long), level, level * Math.abs(level), +!before, +!after,
    before ? (s[0] - before.at(-1)!) / 4 : 0, after ? (after[0] - s.at(-1)!) / 4 : 0,
    before ? (mean(s) - mean(before)) / 4 : 0, after ? (mean(after) - mean(s)) / 4 : 0, (rise / 4) * level,
  ];
}

/** Whether a single syllable has the plain shape of its tone. Nothing else is called right, so the praise and the drawing agree. */
function looks(tone: Tone, s: number[]): boolean {
  const inner = s.slice(1, -1);
  if (tone === 1) return Math.max(...inner) - Math.min(...inner) < 2.5;
  if (tone === 2) return s.at(-1)! - Math.min(...s) > 1 && s[1] - Math.min(...s) < 1.5;
  return tone !== 4 || Math.max(...s.slice(0, 4)) - s.at(-1)! > 1;
}

/** Whether a single syllable moves enough to be called wrong for it. A short level tone is not a falling one. */
function moves(like: Tone, s: number[], target: Tone): boolean {
  const end = mean(s.slice(-2));
  // Many people end a third tone low, which falls too, only less far.
  if (like === 4) return Math.max(...s.slice(0, 4)) - end > (target === 3 ? 6 : 3);
  if (like === 2) return end - Math.min(...s) > 2;
  return like !== 3 || Math.max(s[0], s[1], end) - Math.min(...s) > 2;
}

export interface ToneResult {
  target: Target;
  /** `unclear` when the melody fits no tone well enough to say anything, or could not be read. */
  state: 'right' | 'unclear' | 'off';
  /** What it sounded most like, when it was off. */
  like: Tone | null;
  /** The learner's melody on the scale from 1 (low) to 5 (high) that tones are drawn on. */
  drawn: number[] | null;
}

/** How each tone is drawn. A third tone only rises again at the end of a word. */
export function ideal(tone: Tone, last: boolean, before?: Tone): number[] {
  if (tone === 1) return [5, 5, 5, 5, 5, 5, 5];
  if (tone === 2) return [3, 3, 3.2, 3.6, 4.1, 4.6, 5];
  if (tone === 3) return last ? [2.2, 1.6, 1.1, 1, 1.4, 2.4, 3.6] : [2.2, 1.8, 1.4, 1.2, 1.1, 1, 1];
  if (tone === 4) return [5, 4.8, 4.2, 3.4, 2.5, 1.7, 1];
  // A light syllable falls back to the middle, and is high only after a third tone.
  return Array(POINTS).fill(before === 3 ? 4 : before === 4 ? 1.3 : 2.5);
}

/** Reads the tones of a word from a recording with 16,000 samples a second. Null when they could not be found at all. */
export function readTones(audio: Float32Array, want: Target[]): ToneResult[] | null {
  const all = pieces(melody(audio), want.map((t) => t.syllable.normalize('NFD').replace(/\p{M}/gu, '')));
  if (!all) return null;
  const whole = all.every((p) => p.shape) && (all.length > 1 || all[0].length >= 0.09);
  const drawn = draw(all, want);
  return want.map((target, i) => {
    const result: ToneResult = { target, state: 'unclear', like: null, drawn: drawn[i] };
    if (!whole) return result;
    // A light syllable has no melody of its own to get wrong.
    if (target.tone === 5) return { ...result, state: 'right' };
    const x = traits(all, i);
    const odds = (all.length === 1 ? ALONE : TOGETHER).map((row) => row.reduce((n, w, k) => n + w * x[k], 0));
    const best = Math.max(...odds);
    const behind = Math.exp(best - Math.max(...target.takes.map((t) => odds[t - 1])));
    if (behind <= CLEAR) return { ...result, state: all.length > 1 || looks(target.tone, all[0].shape!) ? 'right' : 'unclear' };
    // A level voice that stays level is right, however short it was.
    if (all.length === 1 && target.tone === 1 && Math.max(...all[0].shape!) - Math.min(...all[0].shape!) < 2) return { ...result, state: 'right' };
    if (behind <= (all.length === 1 ? SURE.alone : SURE.together)) return result;
    const like = (odds.indexOf(best) + 1) as Tone;
    if (all.length === 1 && !moves(like, all[0].shape!, target.tone)) return result;
    return { ...result, state: 'off', like };
  });
}

/** Puts a voice of any height on the scale of the drawing, where it lies closest to the right tones. */
function draw(all: Piece[], want: Target[]): (number[] | null)[] {
  const heights = all.flatMap((p) => p.shape ?? []);
  if (!heights.length) return all.map(() => null);
  // A small melody is not blown up, or a level tone would look like a mountain.
  const unit = Math.max(1.8, (Math.max(...heights) - Math.min(...heights)) / 4);
  const right = all.flatMap((p, i) => (p.shape ? ideal(want[i].tone, i === want.length - 1, want[i - 1]?.tone) : []));
  const shift = mean(right) - mean(heights) / unit;
  // Kept inside the drawing as a whole, so that its shape stays true.
  const low = Math.min(...heights) / unit + shift;
  const high = Math.max(...heights) / unit + shift;
  const fix = low < 0.7 ? 0.7 - low : high > 5.3 ? 5.3 - high : 0;
  return all.map((p) => p.shape?.map((v) => v / unit + shift + fix) ?? null);
}
