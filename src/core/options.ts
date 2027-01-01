import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from './db.ts';
import { listFor } from './lists.ts';
import type { Language, Option, Quiz, Stage, Word } from './types.ts';

// Picks the wrong answers of a multiple-choice question. Unrelated ones give
// the answer away by elimination, but answers that are always alike give a hint
// too. So the four answers fall into groups of close ones in a random pattern,
// and the right one is any of the four. That way the pattern says nothing.

interface Alike {
  /** For each meaning, the sets it is in. A set is a list of meanings, each with its other names. */
  sets: Map<string, string[][][]>;
  swaps: string[][][];
  never: Map<string, Set<number>>;
}

let alike: Alike | null = null;

export function setAlikeRoot(root: string): void {
  const found: Alike = { sets: new Map(), swaps: [], never: new Map() };
  const lines = readFileSync(join(root, 'data', 'alike.txt'), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  lines.forEach((line, i) => {
    const members = line.replace(/^[~=] /, '').split(' | ').map((m) => m.split(' ; ').map((s) => s.trim()));
    if (line.startsWith('= ')) {
      for (const name of members.flat()) found.never.set(plain(name), (found.never.get(plain(name)) ?? new Set()).add(i));
      return;
    }
    if (line.startsWith('~ ')) found.swaps.push(members);
    for (const m of members) {
      // Other names of the same thing are never offered together either.
      for (const name of m) {
        const key = plain(name);
        found.sets.set(key, [...(found.sets.get(key) ?? []), members]);
        if (m.length > 1) found.never.set(key, (found.never.get(key) ?? new Set()).add(1000 + i * 100 + members.indexOf(m)));
      }
    }
  });
  alike = found;
}

const plain = (s: string) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/\(.*?\)/g, (b) => (b === '(side)' ? b : '')).replace(/^(the|an|a) /, '').replace(/[.!?]/g, '').replace(/\s+/g, ' ').trim();

/** The separate meanings in a text such as "to win; to earn". */
export const senses = (meaning: string): string[] => [...new Set(meaning.replace(/\((?!side\)).*?\)/g, '').split(/[;,]/).map(plain).filter(Boolean))];

const FILLER = new Set(['to', 'the', 'a', 'an', 'of', 'be', 'in', 'on', 'at', 'for', 'up', 'out', 'and', 'or', 'not', 'one', 'go', 'get', 'make', 'very', 'with', 'something', 'someone']);
const content = (s: string) => s.split(/[^\p{L}\p{N}]+/u).filter((w) => w && !FILLER.has(w)).map((w) => (w.length > 4 ? w.replace(/(?:ing|ness|ly|es|ed|s)$/, '') : w));

/** Whether two meanings are, or could be taken for, the same. */
export function sameMeaning(a: string, b: string): boolean {
  const [x, y] = [senses(a), senses(b)];
  if (!x.length || !y.length) return a.trim() === b.trim();
  if (x.some((s) => y.includes(s))) return true;
  const sets = new Set(x.flatMap((s) => [...(alike?.never.get(s) ?? [])]));
  return y.some((s) => [...(alike?.never.get(s) ?? [])].some((n) => sets.has(n)));
}

/** Meanings from the same sets, such as "today" and "last week" for "yesterday". */
function near(meaning: string): string[] {
  const own = senses(meaning);
  // The first meaning is the main one.
  for (const s of own) {
    const sets = alike?.sets.get(s);
    if (!sets) continue;
    return shuffle(sets).flatMap((set) => shuffle(set.filter((m) => !m.some((n) => own.includes(plain(n)))))).map((m) => m[0]);
  }
  return [];
}

/** Whether two meanings are in one set, such as "yesterday" and "tomorrow". */
export const closeMeaning = (a: string, b: string): boolean => {
  const other = senses(b);
  return senses(a).some((s) => alike?.sets.get(s)?.some((set) => set.some((m) => m.some((n) => other.includes(plain(n))))));
};

export function shuffle<T>(items: readonly T[]): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** How many of the four answers belong together. */
const PATTERNS = [[1, 1, 1, 1], [2, 1, 1], [2, 2], [3, 1], [4]];
/** How often each pattern comes up for a new word, one being learned, and one that sits. */
const OFTEN = [[50, 30, 12, 8, 0], [15, 25, 25, 20, 15], [5, 15, 30, 20, 30]];

function pattern(strength: number): number[] {
  const odds = OFTEN[Math.max(0, Math.min(OFTEN.length - 1, strength))];
  let left = Math.random() * odds.reduce((a, b) => a + b);
  return PATTERNS[odds.findIndex((o) => (left -= o) < 0)] ?? PATTERNS[0];
}

/**
 * Four answers around the right one. `close` lists answers like the one it gets,
 * best first, and `far` any others. `clash` says that two can't stand together.
 */
export function arrange<T>(right: T, strength: number, close: (item: T) => T[], far: T[], clash: (a: T, b: T) => boolean, sizes = pattern(strength)): T[] {
  const out = [right];
  const fits = (x: T) => !out.some((o) => clash(o, x));
  const fill = (from: T, size: number) => {
    let left = size - 1;
    for (const c of left ? close(from) : []) if (left && fits(c)) (out.push(c), left--);
  };
  // The right answer is equally likely to be any of the four, so a big group holds it more often than a small one.
  const slot = shuffle(sizes.flatMap((n, i) => Array<number>(n).fill(i)))[0];
  fill(right, sizes[slot]);
  // Where the right answer has too few like it, a close pair beside it would make it the odd one out.
  const rest = out.length < sizes[slot] ? Array<number>(4 - out.length).fill(1) : sizes.filter((_, i) => i !== slot);
  const others = shuffle(far);
  for (const size of rest) {
    // A group needs a member that has close ones of its own.
    const seeds = others.filter(fits);
    const seed = (size > 1 ? seeds.slice(0, 25).find((s) => close(s).filter(fits).length >= size - 1) : undefined) ?? seeds[0];
    if (seed === undefined) break;
    out.push(seed);
    fill(seed, size);
  }
  for (const x of others) if (out.length < 4 && fits(x)) out.push(x);
  for (const x of close(right)) if (out.length < 4 && fits(x)) out.push(x);
  return shuffle(out);
}

export interface Entry extends Option {
  topic?: string;
  /** Wrong answers the AI thought of when it described the word. */
  near?: string[];
  /** Whether the learner has met it. */
  met?: boolean;
}

const bare = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f\s'’]/g, '').toLowerCase();
const isVerb = (m: string) => /^to /.test(m);

/** Looks or sounds alike: a shared character, the same syllables in other tones, or one or two letters apart. */
export function lookAlike(a: Entry, b: Entry): boolean {
  if (!a.term || !b.term || a.term === b.term) return false;
  if (/\p{Script=Han}/u.test(a.term)) {
    if (bare(a.reading) === bare(b.reading) && a.reading) return true;
    return Math.abs([...a.term].length - [...b.term].length) < 2 && [...a.term].some((c) => /\p{Script=Han}/u.test(c) && b.term.includes(c));
  }
  const [x, y] = [bare(a.term), bare(b.term)];
  if (Math.abs(x.length - y.length) > 2 || Math.min(x.length, y.length) < 2) return false;
  return apart(x, y) <= (Math.min(x.length, y.length) > 5 ? 2 : 1);
}

function apart(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

export type Ask = 'hear' | 'read' | 'find';

/**
 * Four answers for a word. `find` asks for the word, so its answers are words of
 * the language. The others ask for the meaning, and may offer any meaning.
 */
export function wordOptions(word: Entry, ask: Ask, pool: Entry[], strength: number): Option[] {
  const all = pool.filter((e) => e.meaning && !/variant of/.test(e.meaning) && e.term !== word.term);
  const met = all.filter((e) => e.met);
  // Words the learner has never seen are no use as answers.
  const usable = ask === 'find' && met.length > 3 ? met : all;
  // What the word can also mean, through others that sound or are written the same.
  const twins = pool.filter((e) => e.term !== word.term && word.reading && e.reading === word.reading && ask === 'hear');
  const clash = (a: Entry, b: Entry) =>
    (a.term !== '' && a.term === b.term) || sameMeaning(a.meaning, b.meaning) ||
    [a, b].includes(word) && twins.some((t) => t.term === a.term || t.term === b.term || sameMeaning(t.meaning, a === word ? b.meaning : a.meaning));
  // Words the learner has met come first: a word never seen before is easy to rule out.
  const known = shuffle(usable).sort((a, b) => Number(!!b.met) - Number(!!a.met));
  const bySense = new Map<string, Entry>();
  for (const k of known) {
    const first = senses(k.meaning)[0];
    if (first && !bySense.has(first)) bySense.set(first, k);
  }
  const kept = new Map<Entry, Entry[]>();
  const close = (e: Entry): Entry[] => {
    const had = kept.get(e);
    if (had) return had;
    const wanted = [...(e.near ?? []), ...near(e.meaning)];
    const like = wanted.flatMap((m): Entry[] => {
      const real = bySense.get(senses(m)[0]);
      return real && real !== e ? [real] : ask === 'find' ? [] : [{ term: '', reading: '', meaning: m }];
    });
    const alikes = known.filter((k) => k !== e && lookAlike(e, k)).slice(0, 6);
    const words = new Set(senses(e.meaning).flatMap(content));
    const topical = known.filter((k) => k !== e && k.met && k.topic && k.topic === e.topic && isVerb(k.meaning) === isVerb(e.meaning) && !senses(k.meaning).flatMap(content).some((w) => words.has(w))).slice(0, 4);
    const list = [...(alikes.length && Math.random() < 0.4 ? [...alikes, ...like] : [...like, ...alikes]), ...topical];
    kept.set(e, list);
    return list;
  };
  return arrange(word, strength, close, met.length > 3 ? met : usable, clash).map(({ term, reading, meaning }) => ({ term, reading, meaning }));
}

/** Everything an answer can come from: the learner's own words, and the start of the list where it has meanings. */
function wordPool(db: Db, lang: Language): Map<string, Entry> {
  const list = listFor(lang)?.words ?? [];
  const topics = new Map(list.map((w) => [w.term, w.topic]));
  const pool = new Map<string, Entry>();
  for (const w of list) if (w.meaning && !w.meaning.startsWith('(') && (w.starter !== undefined || (w.band >= 0 && w.band <= Math.max(0, lang.offset)))) pool.set(w.term, { term: w.term, reading: w.reading, meaning: w.meaning, topic: w.topic });
  for (const r of db.all("SELECT term, reading, meaning, near, stage FROM words WHERE lang_id = ? AND kind = 'word' AND meaning <> ''", lang.id)) {
    pool.set(r.term, { term: r.term, reading: r.reading, meaning: r.meaning, topic: topics.get(r.term), near: r.near ? r.near.split(' | ') : [], met: r.stage !== 'unknown' });
  }
  return pool;
}

const STRENGTH: Record<Stage, number> = { unknown: 0, learning: 1, confident: 2, known: 3 };

/** The answers for each word of a lesson or checkpoint. The better a word sits, the closer they get. */
export function quizzes(db: Db, lang: Language, words: Word[]): Record<number, Quiz> {
  const pool = wordPool(db, lang);
  for (const w of words) pool.set(w.term, { ...pool.get(w.term), term: w.term, reading: w.reading, meaning: w.meaning, met: true });
  const all = [...pool.values()];
  return Object.fromEntries(words.map((w) => {
    const [own, strength] = [pool.get(w.term)!, STRENGTH[w.stage]];
    // By ear is the first exercise of a lesson. The others come once every word was practised.
    return [w.id, { hear: wordOptions(own, 'hear', all, strength), read: wordOptions(own, 'read', all, strength + 1), find: wordOptions(own, 'find', all, strength + 1) }];
  }));
}

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The same sentence with one thing changed: "He comes tomorrow" for "He comes today". */
export function changed(sentence: string): string[] {
  const out: string[] = [];
  for (const set of alike?.swaps ?? []) {
    const names = set.flatMap((m) => m.map((n) => [n, m] as const)).sort((a, b) => b[0].length - a[0].length);
    const hit = new RegExp(`(?<![\\p{L}'-])(${names.map(([n]) => escaped(n)).join('|')})(?![\\p{L}'-])`, 'iu').exec(sentence);
    if (!hit) continue;
    const from = names.find(([n]) => n.toLowerCase() === hit[1].toLowerCase())![1];
    const upper = hit[1][0] !== hit[1][0].toLowerCase();
    for (const [to] of shuffle(set.filter((m) => m !== from))) {
      if (sameMeaning(from[0], to)) continue;
      const before = sentence.slice(0, hit.index).replace(/\b(a)n? $/i, (_, a) => (/^[aeiou]/i.test(to) ? `${a}n ` : `${a} `));
      out.push(before + (upper && !before.trim() ? to[0].toUpperCase() + to.slice(1) : to) + sentence.slice(hit.index + hit[1].length));
    }
  }
  return shuffle(out);
}

const wordsOf = (s: string) => new Set(content(s.toLowerCase()));

/** Four translations of which one is right: some close to it, some to each other. */
export function sentenceOptions(right: string, pool: string[], strength: number): string[] {
  const kept = new Map<string, string[]>();
  const size = (s: string) => Math.abs(s.length - right.length);
  const far = [...new Set(pool)].filter((s) => s !== right).sort((a, b) => size(a) - size(b)).slice(0, 24);
  const close = (s: string): string[] => {
    const own = wordsOf(s);
    const shared = (o: string) => [...wordsOf(o)].filter((w) => own.has(w)).length / Math.max(1, own.size);
    if (!kept.has(s)) kept.set(s, [...changed(s), ...far.filter((o) => o !== s && shared(o) >= 0.4)]);
    return kept.get(s)!;
  };
  const same = (a: string, b: string) => {
    const [x, y] = [a, b].map((s) => s.toLowerCase().split(/[^\p{L}\p{N}']+/u).filter(Boolean).sort().join(' '));
    return x === y;
  };
  return arrange(right, strength, close, far, same);
}
