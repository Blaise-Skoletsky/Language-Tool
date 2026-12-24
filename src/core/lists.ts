import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pinyin } from '../shared/pinyin.ts';
import { toSimplified } from '../shared/hanzi.ts';
import { TOPIC_NAMES, type Topic } from '../shared/topics.ts';

// Bundled word lists. Chinese has the official HSK lists with readings and
// meanings. Other languages have their 8,000 most common dictionary forms.

export interface ListWord {
  term: string;
  reading: string;
  meaning: string;
  emoji: string;
  /** Position by how often the word is used, starting at 1. */
  rank: number;
  /** Index into `bands`, or -1 when the word is in no level. */
  band: number;
  /** Level in the HSK version used before 2026, or 0. */
  oldLevel: number;
  /** Set for the hand-picked words that open the lesson path, in their order. */
  starter?: number;
  example?: string;
  exampleMeaning?: string;
  notes?: string;
  topic?: Topic;
}

export interface Band {
  label: string;
  about: string;
}

export interface WordList {
  bands: Band[];
  words: ListWord[];
  /** True for official level lists, false where levels are estimated from frequency. */
  official: boolean;
}

/** The list writes ü as u: in a few places, and one neutral tone as a number. */
const tidy = (reading: string) => reading.replace(/u:/g, 'ü').replace(/[˙5]/g, '');

const HSK: Band[] = ['1', '2', '3', '4', '5', '6', '7-9'].map((n) => ({ label: `HSK ${n}`, about: '' }));
const CEFR: [string, string, number][] = [
  ['A1', 'First words and simple phrases', 600], ['A2', 'Everyday situations', 1500], ['B1', 'Travel, work and opinions', 3000],
  ['B2', 'Most films, news and conversations', 5000], ['C1', 'Almost anything, with nuance', 8000],
];

let root = '';
const cache = new Map<string, WordList | null>();

export function setDataRoot(dir: string): void {
  root = dir;
  topics = null;
  cache.clear();
}

export function wordList(code: string): WordList | null {
  if (cache.has(code)) return cache.get(code)!;
  let list: WordList | null = null;
  if (/^[a-z]{2,3}$/.test(code)) {
    let raw: any[] | null = null;
    try {
      raw = JSON.parse(readFileSync(join(root, 'data', 'lists', `${code}.json`), 'utf8'));
    } catch {
      // No list for this language. Levels are then set by hand and decks come from the AI.
    }
    if (raw && code === 'zh') {
      const byUse = [...raw].sort((a, b) => a[5] - b[5]);
      const rank = new Map(byUse.map((r, i) => [r, i + 1]));
      const words = raw.map((r) => ({ term: r[0], reading: tidy(r[1]), meaning: r[2], emoji: r[6], rank: rank.get(r)!, band: r[3] - 1, oldLevel: r[4] }));
      list = {
        official: true,
        words,
        bands: HSK.map((b, i) => ({ ...b, about: `${words.filter((w) => w.band === i).length.toLocaleString('en')} words` })),
      };
    } else if (raw) {
      list = {
        official: false,
        bands: CEFR.map(([label, about]) => ({ label, about })),
        words: raw.map((term, i) => ({
          term, reading: '', meaning: '', emoji: '', rank: i + 1, oldLevel: 0, band: CEFR.findIndex((b) => i < b[2]),
        })),
      };
    }
  }
  if (list) {
    addTopics(list, code);
    addStarters(list, code);
  }
  cache.set(code, list);
  return list;
}

const ARTICLES: Record<string, RegExp> = {
  fr: /^(le |la |les |l'|un |une |des |se |s')/, es: /^(el |la |los |las |un |una )/, it: /^(il |lo |la |i |gli |le |l'|un |uno |una |un')/,
  pt: /^(o |a |os |as |um |uma )/, de: /^(der |die |das |ein |eine |sich )/, nl: /^(de |het |een )/, en: /^(the |a |an |to )/, ca: /^(el |la |els |les |l'|un |una )/,
};

/** The form a word is matched by: lower case, no punctuation, and "le chien" becomes "chien". */
export function keyOf(term: string, code: string): string {
  const s = (code === 'zh' ? toSimplified(term) : term).normalize('NFKC').toLocaleLowerCase().replace(/[’‘`]/g, "'").replace(/[([（【][^)\]）】]*[)\]）】]/g, ' ').replace(/[^\p{L}\p{M}\p{N}' -]+/gu, ' ').replace(/\s+/g, ' ').trim();
  const bare = ARTICLES[code] ? s.replace(ARTICLES[code], '') : s;
  return bare || s;
}

/** The list for a learner. Its meanings are in English, so the AI writes them for speakers of other languages. */
export function listFor(lang: { code: string; nativeCode: string }): WordList | null {
  const list = wordList(lang.code);
  if (!list || lang.nativeCode === 'en') return list;
  return { ...list, words: list.words.map((w) => ({ ...w, meaning: '', example: '', exampleMeaning: '', notes: '' })) };
}

let topics: Record<string, string> | null = null;

/** One letter for each word of the list: "a" is the first topic, and "." is none. */
function addTopics(list: WordList, code: string): void {
  try {
    topics ??= JSON.parse(readFileSync(join(root, 'data', 'topics.json'), 'utf8')) as Record<string, string>;
  } catch {
    return; // Units then simply follow how common the words are.
  }
  const letters = topics[code] ?? '';
  list.words.forEach((w, i) => {
    const topic = TOPIC_NAMES[letters.charCodeAt(i) - 97];
    if (topic) w.topic = topic;
  });
}

/** The most common words are mostly grammar, so the first lessons follow a hand-made list. */
function addStarters(list: WordList, code: string): void {
  let raw: string;
  try {
    raw = readFileSync(join(root, 'data', 'starters', `${code}.txt`), 'utf8');
  } catch {
    return;
  }
  const byTerm = new Map(list.words.map((w) => [w.term, w]));
  raw.split('\n').filter((l) => l && !l.startsWith('#')).forEach((line, i) => {
    const [term, meaning, emoji, example, exampleMeaning, notes] = line.split('|').map((s) => s.trim());
    let word = byTerm.get(term);
    if (!word) {
      // Useful in this app, though no official list has it.
      word = { term, reading: code === 'zh' ? pinyin(term) : '', meaning, emoji: '', rank: list.words.length + 1, band: -1, oldLevel: 0 };
      list.words.push(word);
    }
    Object.assign(word, { starter: i, meaning: meaning || word.meaning, emoji: emoji || word.emoji, example, exampleMeaning, notes });
  });
}
