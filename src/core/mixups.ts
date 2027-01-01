import { inScript } from '../shared/hanzi.ts';
import { soundsSame } from '../shared/apart.ts';
import type { Db } from './db.ts';
import { pay } from './game.ts';
import { closeMeaning, lookAlike, sameMeaning, senses, shuffle } from './options.ts';
import { dayEnd } from './scheduler.ts';
import type { Language, LookalikeAsk, LookalikePair, Word } from './types.ts';
import { findWord, getLanguage, getWord } from './words.ts';

// The pairs of words that this learner has taken for each other. Each pair comes
// back in a short round of its own until it was clean three times.

const DAY = 86_400_000;
const WAITS = [2, 7]; // Days until the next round after the first and second clean one. After the third the pair is done.
const ASKS = 4; // Questions for each pair.

/** Keeps the two in one order, so that a pair is one row whichever of them was asked. */
const ordered = (x: number, y: number): [number, number] => (x < y ? [x, y] : [y, x]);

/** Words that are alike are a mix-up the first time. Any others may have been a guess, so they have to come twice. */
const alike = (a: Word, b: Word) => lookAlike(a, b) || closeMeaning(a.meaning, b.meaning);

/** Notes that the learner took one word for another. */
export function mixedUp(db: Db, wordId: number, otherId: number, now = Date.now()): boolean {
  const [word, other] = [getWord(db, wordId), getWord(db, otherId)];
  if (word.id === other.id || word.langId !== other.langId || word.kind !== 'word' || other.kind !== 'word') return false;
  // Two words for the same thing can't be told apart by what they mean.
  if (!word.meaning || !other.meaning || sameMeaning(word.meaning, other.meaning)) return false;
  const [a, b] = ordered(word.id, other.id);
  const before = db.get('SELECT times FROM mixups WHERE a = ? AND b = ?', a, b)?.times ?? 0;
  const due = before || alike(word, other) ? now : 0;
  db.run('INSERT INTO mixups (a, b, times, due) VALUES (?, ?, 1, ?) ON CONFLICT (a, b) DO UPDATE SET times = times + 1, clean = 0, due = excluded.due', a, b, due);
  return true;
}

/** The same for an answer that is only known by its written form. Words outside the word base are left out. */
export function mixedUpWith(db: Db, wordId: number, term: string, now = Date.now()): boolean {
  const word = getWord(db, wordId);
  const other = findWord(db, getLanguage(db, word.langId), term);
  return !!other && mixedUp(db, wordId, other.id, now);
}

/** Takes the last note back, for an answer that was right after all. */
export function notMixedUp(db: Db, wordId: number, otherId: number): void {
  const [a, b] = ordered(wordId, otherId);
  db.run('UPDATE mixups SET times = times - 1 WHERE a = ? AND b = ?', a, b);
  db.run('DELETE FROM mixups WHERE a = ? AND b = ? AND times < 1', a, b);
}

const letters = (s: string) => s.normalize('NFD').replace(/[^\p{L}]/gu, '').toLowerCase();
const bare = (s: string) => s.toLowerCase().replace(/[.!?]/g, '').replace(/^(to|the|an|a) /, '').trim();

/**
 * The word that a wrong answer on a card belongs to, if it is clearly one the learner mixes up with this one.
 * A spoken word of the new language is left out, because speech recognition mishears too many of them.
 */
export function wordSaid(db: Db, word: Word, answer: string, side: 'word' | 'meaning'): Word | null {
  const said = side === 'meaning' ? bare(answer) : letters(answer);
  if (!said || word.kind !== 'word') return null;
  const own = side === 'meaning' ? senses(word.meaning).map(bare) : [letters(word.term), letters(word.reading)];
  if (own.includes(said)) return null;
  const found = db.all("SELECT id, term, reading, meaning FROM words WHERE lang_id = ? AND kind = 'word' AND stage <> 'unknown' AND meaning <> '' AND id <> ?", word.langId, word.id)
    .filter((r) => (side === 'meaning' ? senses(r.meaning).map(bare) : [letters(r.term), letters(r.reading)]).includes(said))
    .map((r) => getWord(db, r.id))
    .filter((o) => alike(word, o) && !sameMeaning(word.meaning, o.meaning));
  return found.length === 1 ? found[0] : null;
}

/** What a learner reads about the word they gave instead. */
export const aboutOther = (lang: Language, other: Word) =>
  `${lang.code === 'zh' ? inScript(other.term, lang.script) : other.term}${other.reading ? ` (${other.reading})` : ''} means “${other.meaning}”.`;

// A word has to be met, and one that the learner says they know is not asked about.
const READY = `FROM mixups m JOIN words a ON a.id = m.a JOIN words b ON b.id = m.b
  WHERE a.lang_id = ? AND m.due BETWEEN 1 AND ? AND a.stage <> 'unknown' AND b.stage <> 'unknown'
  AND a.suspended = 0 AND b.suspended = 0 AND a.claimed = 0 AND b.claimed = 0`;

/** The pairs that wait for a round, by name, for the roadmap. */
export function waitingPairs(db: Db, langId: number, now = Date.now()): { count: number; pairs: [string, string][] } {
  const rows = db.all(`SELECT a.term AS x, b.term AS y ${READY} ORDER BY m.due, m.a, m.b`, langId, now);
  return { count: rows.length, pairs: rows.slice(0, 4).map((r) => [r.x, r.y]) };
}

/** Four questions in which each word is asked for at least once, so that the last one can't be worked out. */
function asks(a: Word, b: Word, code: string): LookalikeAsk[] {
  const kinds = shuffle<LookalikeAsk['kind']>(['find', 'read']);
  if (!soundsSame(a, b, code)) kinds.unshift('hear');
  const words = shuffle([a.id, b.id, ...Array.from({ length: ASKS - 2 }, () => (Math.random() < 0.5 ? a.id : b.id))]);
  return shuffle(words.map((word, i) => ({ kind: kinds[i % kinds.length], word })));
}

/** The next round: the pairs that have waited longest. */
export function lookalikes(db: Db, langId: number, limit = 3, now = Date.now()): LookalikePair[] {
  const { code } = getLanguage(db, langId);
  return db.all(`SELECT m.a, m.b ${READY} ORDER BY m.due, m.a, m.b LIMIT ?`, langId, now, limit).map((r) => {
    const [a, b] = [getWord(db, r.a), getWord(db, r.b)];
    return { a, b, asks: asks(a, b, code) };
  });
}

/** Puts a pair off after a clean round, and brings it back tomorrow after any other. */
export function finishLookalikes(db: Db, langId: number, results: { a: number; b: number; clean: boolean }[], now = Date.now()): { coins: number } {
  return db.tx(() => {
    let done = 0;
    for (const r of results) {
      const [a, b] = ordered(Number(r.a), Number(r.b));
      const pair = db.get('SELECT m.clean FROM mixups m JOIN words w ON w.id = m.a WHERE m.a = ? AND m.b = ? AND w.lang_id = ?', a, b, langId);
      if (!pair) continue;
      done++;
      if (!r.clean) db.run('UPDATE mixups SET clean = 0, due = ? WHERE a = ? AND b = ?', dayEnd(now), a, b);
      else if (pair.clean >= WAITS.length) db.run('DELETE FROM mixups WHERE a = ? AND b = ?', a, b);
      else db.run('UPDATE mixups SET clean = clean + 1, due = ? WHERE a = ? AND b = ?', now + WAITS[pair.clean] * DAY, a, b);
    }
    return { coins: done ? pay(db, langId, 'lookalikes', now) : 0 };
  });
}
