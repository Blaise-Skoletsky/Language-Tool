import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { toTraditional } from '../shared/hanzi.ts';
import { Db, UserError } from './db.ts';
import { wordList } from './lists.ts';
import { getLanguage } from './words.ts';

export interface DrawItem {
  char: string;
  /** Not drawn before, so the strokes are shown first. */
  fresh: boolean;
  best: number;
  word: { term: string; reading: string; meaning: string };
}

/** Languages written with these characters. The strokes follow the order taught in mainland China. */
export const canDraw = (code: string) => code === 'zh' || code === 'yue';

const HAN = /\p{Script=Han}/u;

export function strokes(root: string, char: string): string {
  if ([...char].length !== 1 || !HAN.test(char)) throw new UserError('Pick one character.');
  // The packaged app has its own copy. In development it comes from the npm package.
  for (const dir of [join(root, 'data', 'strokes'), join(root, 'node_modules', 'hanzi-writer-data')]) {
    const path = join(dir, `${char}.json`);
    if (existsSync(path)) return readFileSync(path, 'utf8');
  }
  throw new UserError(`There are no strokes for ${char} yet.`, 404);
}

/** Picks characters to draw: those that are due, then new ones from the learner's words, then the weakest. */
export function drawSet(db: Db, root: string, langId: number, only = '', count = 6, now = Date.now()): DrawItem[] {
  const lang = getLanguage(db, langId);
  if (!canDraw(lang.code)) throw new UserError(`Drawing is only for Chinese characters, so ${lang.name} has none.`);
  const show = (s: string) => (lang.code === 'zh' && lang.script === 'traditional' ? toTraditional(s) : s);
  let words = db.all("SELECT term, reading, meaning FROM words WHERE lang_id = ? AND kind = 'word' AND stage <> 'unknown' ORDER BY assumed, started, id LIMIT 3000", langId) as { term: string; reading: string; meaning: string }[];
  if (words.length < 4) words = [...words, ...(wordList(lang.code)?.words ?? []).filter((w) => w.starter !== undefined).sort((a, b) => a.starter! - b.starter!)];
  const from = new Map<string, DrawItem['word']>();
  if (only) for (const c of [...show(only)].filter((c) => HAN.test(c))) from.set(c, words.find((w) => show(w.term) === c) ?? words.find((w) => w.term === only) ?? { term: only, reading: '', meaning: '' });
  else {
    for (const w of [...words].sort((a, b) => Number([...a.term].length > 1) - Number([...b.term].length > 1))) {
      // A character that is a word by itself is shown with that meaning.
      for (const c of [...show(w.term)]) if (HAN.test(c) && !from.has(c)) from.set(c, { term: w.term, reading: w.reading, meaning: w.meaning });
    }
  }
  const seen = new Map(db.all('SELECT * FROM drawings WHERE lang_id = ?', langId).map((r) => [r.char as string, r]));
  const order = [...new Set(words.flatMap((w) => [...show(w.term)]))];
  const chars = only ? [...from.keys()] : [
    ...[...seen.values()].filter((r) => r.due <= now && from.has(r.char)).sort((a, b) => a.due - b.due).map((r) => r.char as string),
    ...order.filter((c) => from.has(c) && !seen.has(c)),
    ...[...seen.values()].filter((r) => r.due > now && from.has(r.char)).sort((a, b) => a.last - b.last).map((r) => r.char as string), // `last` is the latest score, so the weakest come first.
  ];
  const out: DrawItem[] = [];
  for (const char of chars) {
    if (out.length >= (only ? 8 : count)) break;
    try {
      strokes(root, char);
    } catch {
      continue; // A rare character without stroke data.
    }
    const r = seen.get(char);
    out.push({ char, fresh: !r, best: r?.best ?? 0, word: from.get(char)! });
  }
  return out;
}

/** Keeps the score. A character drawn well comes back after twice as long each time. */
export function saveDrawing(db: Db, langId: number, char: string, score: number, now = Date.now()): void {
  const s = Math.max(0, Math.min(100, Math.round(score)));
  const old = db.get('SELECT * FROM drawings WHERE lang_id = ? AND char = ?', langId, char);
  const days = s >= 80 ? Math.min(120, Math.max(1, (old?.days ?? 0) * 2 || 1)) : 0;
  db.run(
    'INSERT INTO drawings (lang_id, char, last, best, times, days, due) VALUES (?, ?, ?, ?, 1, ?, ?) ON CONFLICT (lang_id, char) DO UPDATE SET last = excluded.last, best = MAX(best, excluded.best), times = times + 1, days = excluded.days, due = excluded.due',
    langId, char, s, s, days, now + days * 86_400_000,
  );
}
