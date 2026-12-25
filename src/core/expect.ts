import { pinyin } from '../shared/pinyin.ts';
import type { Db } from './db.ts';
import { wordList } from './lists.ts';
import { norm, similarity, spokenForms } from './match.ts';
import { senses, shuffle } from './options.ts';
import type { Expected, Language } from './types.ts';

// A single word is too short for speech recognition to be sure what it heard.
// So the app also asks the other way round: does the recording fit this word
// better than it fits a handful of others? These are the words to compare.

const OTHERS = 14;

const plain = (s: string) => norm(s).replace(/ /g, '');

/** The forms that count as the word, and other words of about the same length. */
export function expectWord(lang: Language, term: string): Expected {
  const want = spokenForms(term, lang.code);
  const list = wordList(lang.code);
  if (!list || !want.length) return { want, others: [] };
  const taken = new Set(want.map(plain));
  let differs = (_: string) => true;
  if (lang.code === 'zh') {
    // 他, 她 and 它 are one sound, so any of them will do. The same syllable in another tone is
    // neither right nor a fair rival: recognition is not sure enough of the tone of a lone syllable.
    const sounds = want.map((w) => pinyin(w));
    const bare = new Set(want.map((w) => pinyin(w, { toneType: 'none' })));
    want.push(...list.words.filter((w) => !taken.has(w.term) && sounds.includes(pinyin(w.term))).slice(0, 4).map((w) => w.term));
    differs = (t) => !bare.has(pinyin(t, { toneType: 'none' }));
  }
  const size = Math.min(...want.map((w) => plain(w).length));
  const common = list.words.slice(0, 1200).map((w) => w.term).filter((t) => !taken.has(plain(t)) && plain(t).length > (lang.code === 'zh' ? 0 : 1));
  // Half are about as long, and half are not, so that a short word cannot pass for a long one only because no other is short.
  const near = (t: string) => Math.abs(plain(t).length - size) <= (lang.code === 'zh' ? 0 : 2);
  // A word that is nearly the same would turn small slips of the tongue into mistakes.
  const all = shuffle(common).filter((t) => differs(t) && !want.some((w) => similarity(plain(t), plain(w)) >= 0.5));
  const alike = all.filter(near).slice(0, OTHERS / 2);
  return { want, others: [...alike, ...all.filter((t) => !near(t) && plain(t).length <= Math.max(size, 6))].slice(0, OTHERS) };
}

/** The same for a meaning, said in the learner's own language. */
export function expectMeaning(db: Db, lang: Language, wordId: number, meaning: string): Expected {
  const want = senses(meaning).filter((s) => s.split(' ').length <= 4);
  const taken = new Set(senses(meaning));
  const others = db.all("SELECT meaning FROM words WHERE lang_id = ? AND kind = 'word' AND meaning <> '' AND id <> ? ORDER BY RANDOM() LIMIT 60", lang.id, wordId)
    .map((r) => senses(r.meaning)).filter((s) => s.length && !s.some((x) => taken.has(x))).map((s) => s[0]).filter((s) => s.split(' ').length <= 3);
  return { want, others: [...new Set(others)].slice(0, OTHERS) };
}
