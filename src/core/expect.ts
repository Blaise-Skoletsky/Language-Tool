import type { Db } from './db.ts';
import { wordList } from './lists.ts';
import { norm, spokenForms } from './match.ts';
import { senses, shuffle } from './options.ts';
import type { Expected, Language } from './types.ts';

// A single word is too short for speech recognition to be sure what it heard.
// So the app also asks the other way round: does the recording fit this word
// better than it fits a handful of others? These are the words to compare.

const OTHERS = 16;

const plain = (s: string) => norm(s).replace(/ /g, '');

/** The forms that count as the word, and other words of about the same length. */
export function expectWord(lang: Language, term: string): Expected {
  const want = spokenForms(term, lang.code);
  const list = wordList(lang.code);
  if (!list || !want.length) return { want, others: [] };
  const taken = new Set(want.map(plain));
  const size = Math.min(...want.map((w) => plain(w).length));
  const common = list.words.slice(0, 1200).map((w) => w.term).filter((t) => !taken.has(plain(t)) && plain(t).length > (lang.code === 'zh' ? 0 : 1));
  // For Chinese the number of syllables gives a word away, so most of the others have as many.
  const near = common.filter((t) => Math.abs(plain(t).length - size) <= (lang.code === 'zh' ? 0 : 2));
  return { want, others: [...new Set([...shuffle(near).slice(0, OTHERS), ...shuffle(common)])].slice(0, OTHERS) };
}

/** The same for a meaning, said in the learner's own language. */
export function expectMeaning(db: Db, lang: Language, wordId: number, meaning: string): Expected {
  const want = senses(meaning).filter((s) => s.split(' ').length <= 4);
  const taken = new Set(senses(meaning));
  const others = db.all("SELECT meaning FROM words WHERE lang_id = ? AND kind = 'word' AND meaning <> '' AND id <> ? ORDER BY RANDOM() LIMIT 60", lang.id, wordId)
    .map((r) => senses(r.meaning)).filter((s) => s.length && !s.some((x) => taken.has(x))).map((s) => s[0]).filter((s) => s.split(' ').length <= 3);
  return { want, others: [...new Set(others)].slice(0, OTHERS) };
}
