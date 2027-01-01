import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { toSimplified, toTraditional } from '../shared/hanzi.ts';
import { Db, UserError } from './db.ts';
import { wordList } from './lists.ts';
import { currentLevel, getLanguage } from './words.ts';

/** One character to draw. */
export interface DrawCell {
  char: string;
  /** Not drawn before, so the strokes are shown first. */
  fresh: boolean;
  best: number;
  /** Printed behind it, because it can't be drawn: punctuation, Latin letters, or a rare character without strokes. */
  after: string;
}

/** A word or a sentence. The learner writes all of it, with a space for each character. */
export interface DrawItem {
  kind: 'word' | 'sentence';
  text: string;
  /** Printed in front of the first space. */
  before: string;
  cells: DrawCell[];
  word: { term: string; reading: string; meaning: string };
}

/** Languages written with these characters. The strokes follow the order taught in mainland China. */
export const canDraw = (code: string) => code === 'zh' || code === 'yue';

const HAN = /\p{Script=Han}/u;

// The packaged app has its own copy. In development it comes from the npm package.
const strokeFile = (root: string, char: string) => [join(root, 'data', 'strokes'), join(root, 'node_modules', 'hanzi-writer-data')].map((dir) => join(dir, `${char}.json`)).find((path) => existsSync(path));

export function strokes(root: string, char: string): string {
  if ([...char].length !== 1 || !HAN.test(char)) throw new UserError('Pick one character.');
  const path = strokeFile(root, char);
  if (!path) throw new UserError(`There are no strokes for ${char} yet.`, 404);
  return readFileSync(path, 'utf8');
}

const GOOD = 80;

/** Sentences start at the first level. How many a round has, and how many characters they may have, grows with each level. */
export const sentencePlan = (reached: number) => (reached < 0 ? { count: 0, length: 0 } : { count: Math.min(3, reached + 1), length: Math.min(18, 6 + reached * 3) });

/**
 * Picks what to draw: words with characters that are due, then those with new
 * characters, then the weakest. `count` is about how many characters that makes.
 * Sentences of characters the learner already draws well come last.
 */
export function drawSet(db: Db, root: string, langId: number, only = '', count = 6, now = Date.now()): DrawItem[] {
  const lang = getLanguage(db, langId);
  if (!canDraw(lang.code)) throw new UserError(`Drawing is only for Chinese characters, so ${lang.name} has none.`);
  const show = (s: string) => (lang.code === 'zh' && lang.script === 'traditional' ? toTraditional(s) : s);
  const seen = new Map(db.all('SELECT * FROM drawings WHERE lang_id = ?', langId).map((r) => [r.char as string, r]));
  const known = new Map<string, boolean>();
  const drawable = (c: string) => {
    if (!known.has(c)) known.set(c, HAN.test(c) && !!strokeFile(root, c));
    return known.get(c)!;
  };
  const used = new Set<string>(); // Characters that are already in this round.
  const isNew = (c: string) => !seen.has(c) && !used.has(c) && drawable(c);
  const isDue = (c: string) => !used.has(c) && (seen.get(c)?.due ?? Infinity) <= now;
  const out: DrawItem[] = [];
  const add = (kind: DrawItem['kind'], text: string, word: DrawItem['word']) => {
    const item: DrawItem = { kind, text, before: '', cells: [], word };
    for (const char of text) {
      if (drawable(char)) {
        item.cells.push({ char, fresh: isNew(char), best: seen.get(char)?.best ?? 0, after: '' });
        used.add(char);
      } else if (item.cells.length) item.cells.at(-1)!.after += char;
      else item.before += char;
    }
    if (item.cells.length) out.push(item);
  };

  const list = wordList(lang.code)?.words ?? [];
  if (only) {
    const plain = lang.code === 'zh' ? toSimplified(only) : only;
    const w = db.get('SELECT term, reading, meaning FROM words WHERE lang_id = ? AND term IN (?, ?)', langId, only, plain) ?? list.find((w) => w.term === only || w.term === plain);
    add('word', show(only), { term: w?.term ?? only, reading: w?.reading ?? '', meaning: w?.meaning ?? '' });
    return out;
  }

  const saved = db.all("SELECT term, reading, meaning, example, example_reading, example_meaning FROM words WHERE lang_id = ? AND kind = 'word' AND stage <> 'unknown' ORDER BY assumed, started, id LIMIT 3000", langId);
  const starters = saved.length < 4 ? list.filter((w) => w.starter !== undefined).sort((a, b) => a.starter! - b.starter!) : [];
  const words = [...saved, ...starters].map((w) => {
    const text = show(w.term);
    return { text, chars: [...text], word: { term: w.term as string, reading: w.reading as string, meaning: w.meaning as string } };
  });
  const size = () => out.reduce((n, i) => n + i.cells.length, 0);
  /** Practises a character inside the word that fits best: nothing new in it, as much as possible due, and rather a long word. */
  const practise = (char: string) => {
    if (used.has(char)) return;
    const rank = (chars: string[]) => chars.filter(isNew).length * -100 + chars.filter(isDue).length * 10 + Math.min(chars.length, 9);
    let best: (typeof words)[number] | undefined;
    for (const w of words) if (w.chars.includes(char) && (!best || rank(w.chars) > rank(best.chars))) best = w;
    if (best) add('word', best.text, best.word);
  };
  const drawn = [...seen.values()];
  for (const r of drawn.filter((r) => r.due <= now).sort((a, b) => a.due - b.due)) if (size() < count) practise(r.char);
  for (const w of words) {
    if (size() >= count) break;
    if (w.chars.some(isNew)) add('word', w.text, w.word);
  }
  // `last` is the latest score, so the weakest come first.
  for (const r of drawn.filter((r) => r.due > now).sort((a, b) => a.last - b.last)) if (size() < count) practise(r.char);

  const plan = sentencePlan(currentLevel(db, lang)?.reached ?? -1);
  if (plan.count) {
    const fit = new Map<string, { text: string; rank: number; word: DrawItem['word'] }>();
    for (const w of saved) {
      const text = show(w.example);
      const chars = [...text].filter((c) => HAN.test(c));
      if (chars.length < 3 || chars.length > plan.length || !chars.every((c) => (seen.get(c)?.last ?? 0) >= GOOD)) continue;
      // Chance decides between equals, so that the same sentence does not come every time.
      fit.set(text, { text, rank: chars.filter(isDue).length + Math.random(), word: { term: w.example, reading: w.example_reading, meaning: w.example_meaning } });
    }
    for (const s of [...fit.values()].sort((a, b) => b.rank - a.rank).slice(0, plan.count)) add('sentence', s.text, s.word);
  }
  return out;
}

/** Keeps the scores of one word or sentence and returns how many characters were drawn well. A character drawn well comes back after twice as long each time. */
export function saveDrawings(db: Db, langId: number, chars: { char: string; score: number }[], now = Date.now()): number {
  // A character that is in the word twice counts once, with its weaker score.
  const scores = new Map<string, number>();
  for (const c of chars) {
    const s = Math.max(0, Math.min(100, Math.round(Number(c.score) || 0)));
    scores.set(String(c.char), Math.min(s, scores.get(String(c.char)) ?? 100));
  }
  let good = 0;
  for (const [char, s] of scores) {
    const old = db.get('SELECT * FROM drawings WHERE lang_id = ? AND char = ?', langId, char);
    // Drawn well before it was due, because a word brought it along: its date stays.
    const early = s >= GOOD && old && old.due > now;
    const days = early ? old.days : s >= GOOD ? Math.min(120, Math.max(1, (old?.days ?? 0) * 2)) : 0;
    db.run(
      'INSERT INTO drawings (lang_id, char, last, best, times, days, due) VALUES (?, ?, ?, ?, 1, ?, ?) ON CONFLICT (lang_id, char) DO UPDATE SET last = excluded.last, best = MAX(best, excluded.best), times = times + 1, days = excluded.days, due = excluded.due',
      langId, char, s, s, days, early ? old.due : now + days * 86_400_000,
    );
    if (s >= GOOD) good++;
  }
  return good;
}
