import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pinyin } from '../shared/pinyin.ts';
import { ask } from './ai/cli.ts';
import { list, obj, str } from './ai/schema.ts';
import { Db, UserError } from './db.ts';
import { keyOf } from './lists.ts';
import { learnerProfile } from './tutor.ts';
import type { Labels, Language } from './types.ts';
import { addWord, CONFIDENT_DAYS, currentLevel, ensureDeck, getLanguage } from './words.ts';

// The app's own text, in the language being learned. A label changes over once
// the learner is good at every word in it, so the app slowly turns into that language.
// data/labels.txt holds Chinese and French. The AI writes the others once.

interface Label {
  english: string;
  text: string;
  reading: string;
  /** The words to know first, as keys of the word base. */
  words: string[];
}

const TIMES = 3; // How often a word must have been answered before the app uses it.
const ENOUGH = 2; // Meanings are explained in the language itself from the third level on: HSK 3, or B1.
const DECK = 'Words of this app';

let read: { root: string; rows: string[][] } | null = null;
const made = new Map<string, Label[]>();

export function labelRows(root: string): string[][] {
  if (read?.root !== root) {
    const lines = readFileSync(join(root, 'data', 'labels.txt'), 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('#'));
    read = { root, rows: lines.map((l) => l.split(' | ').map((s) => s.trim())) };
    made.clear();
  }
  return read.rows;
}

/** Words to know, without numbers, punctuation and the like. */
const wanted = (words: string[], code: string) => [...new Set(words.filter((w) => /\p{L}/u.test(w) && !['{n}', 'AI', 'Anki'].includes(w)).map((w) => keyOf(w, code)))];

function own(root: string, code: string): Label[] | null {
  if (code !== 'zh' && code !== 'fr') return null;
  const rows = labelRows(root);
  if (!made.has(code)) {
    made.set(code, rows.map(([english, chinese, french, words]) => {
      if (code === 'fr') return { english, text: french, reading: '', words: wanted(words.split(','), code) };
      const parts = chinese.split(' ');
      const text = parts.join('');
      return { english, text, reading: spoken(parts), words: wanted(parts, code) };
    }));
  }
  return made.get(code)!;
}

/** Pinyin with a space between words. It is read from the whole label, so that 长 and the like come out right. */
function spoken(parts: string[]): string {
  const all = pinyin(parts.join(''), { type: 'array' });
  let at = 0;
  return parts.map((p) => all.slice(at, (at += [...p].length)).join('')).join(' ').replace(/ (?=[，。！？、；：”])/g, '');
}

function labelsOf(db: Db, root: string, lang: Language): Label[] {
  return own(root, lang.code) ?? db.all('SELECT english, text, reading, words FROM ui_labels WHERE lang_id = ?', lang.id).map((r) => ({ english: r.english, text: r.text, reading: r.reading, words: JSON.parse(r.words) }));
}

/** Every label with its translation, and whether the learner is ready for it. */
export function labelsFor(db: Db, root: string, langId: number): Labels {
  const lang = getLanguage(db, langId);
  const labels = labelsOf(db, root, lang);
  // Only words the learner has shown to be good at, or said they know. A level test or a chosen level
  // proves nothing about a single word, and one that was hard last time is not ready.
  // Reading it is enough, so its other sides may lag behind.
  const known = new Set(db.all(
    `SELECT w.key FROM words w WHERE w.lang_id = ? AND w.kind = 'word' AND (w.claimed > 0 OR w.assumed = 0
       AND (w.stage IN ('confident', 'known') OR EXISTS (SELECT 1 FROM skills s WHERE s.word_id = w.id AND s.side = 'written' AND s.state = 2 AND s.stability >= ?))
       AND (SELECT COUNT(*) FROM reviews r WHERE r.word_id = w.id) >= ?
       AND (SELECT r.rating FROM reviews r WHERE r.word_id = w.id ORDER BY r.id DESC LIMIT 1) >= 3)`, langId, CONFIDENT_DAYS, TIMES,
  ).map((r) => r.key as string));
  return Object.fromEntries(labels.map((l) => [l.english, [l.text, l.reading, l.words.length > 0 && l.words.every((w) => known.has(w))]]));
}

/** Whether the AI still has to translate the labels. Text the app learned since then counts too. */
export function needsLabels(db: Db, root: string, langId: number): boolean {
  const lang = getLanguage(db, langId);
  return !own(root, lang.code) && missing(db, root, langId).length > 0;
}

const missing = (db: Db, root: string, langId: number) => {
  const have = new Set(db.all('SELECT english FROM ui_labels WHERE lang_id = ?', langId).map((r) => r.english));
  return labelRows(root).map((r) => r[0]).filter((e) => !have.has(e));
};

/** Translates the next labels, and puts the words they need into a deck of their own. */
export async function writeLabels(db: Db, root: string, langId: number): Promise<void> {
  const lang = getLanguage(db, langId);
  const batch = missing(db, root, langId).slice(0, 100);
  if (!batch.length) return;
  const first = !db.get('SELECT 1 AS x FROM ui_labels WHERE lang_id = ?', langId);
  const word = obj({ term: str(`In ${lang.name}, in dictionary form`), reading: str('Reading (kana or romanization), or empty for Latin script'), meaning: str(`In ${lang.native}`), example: str(`A very short, simple sentence in ${lang.name}`), exampleMeaning: str(`The sentence in ${lang.native}`) });
  const out = await ask<{ labels: { number: number; text: string; reading: string; words: string[] }[]; core: { term: string; reading: string; meaning: string; example: string; exampleMeaning: string }[] }>(db, {
    quick: true,
    schema: obj({
      labels: list(obj({ number: { type: 'number' }, text: str(`In ${lang.name}`), reading: str('Reading, or empty for Latin script'), words: list(str(), 'Dictionary forms of the words a learner must know to understand it, without articles and the like') })),
      core: list(word),
    }),
    prompt: `Translate the labels of a language learning app into ${lang.name}. A learner of ${lang.name} sees them once they know the words in them.

${learnerProfile(db, lang)}

- Use the plainest common words that real apps in ${lang.name} use, in an informal tone. Buttons stay short.
- Keep {n} where it stands for a number, and return the number of each label.
${first ? `- In "core", list the 32 most useful words for these labels, such as start, skip, next, listen, read, write, card, word, lesson, settings, easy and hard. Most useful first.` : '- Leave "core" empty.'}

LABELS
${batch.map((l, i) => `${i + 1}. ${l}`).join('\n')}`,
  });
  const good = out.labels.filter((l) => batch[l.number - 1] && l.text.trim() && batch[l.number - 1].includes('{n}') === l.text.includes('{n}'));
  if (good.length < batch.length / 2) throw new UserError('The AI did not return the labels. Try again.', 502);
  db.tx(() => {
    for (const l of good) db.run('INSERT OR REPLACE INTO ui_labels VALUES (?, ?, ?, ?, ?)', langId, batch[l.number - 1], l.text.trim(), l.reading.trim(), JSON.stringify(wanted(l.words, lang.code)));
    // One that came back unusable stays in the learner's own language, so that it is not asked for again and again.
    const done = new Set(good.map((l) => batch[l.number - 1]));
    for (const e of batch) if (!done.has(e)) db.run("INSERT OR REPLACE INTO ui_labels VALUES (?, ?, ?, '', '[]')", langId, e, e);
    const core = out.core.filter((w) => w.term.trim() && w.meaning.trim());
    if (first && core.length) {
      const deckId = ensureDeck(db, langId, DECK);
      for (const w of core) addWord(db, lang, { ...w, kind: 'word' }, { deckId });
    }
  });
}

// ---- Definitions -----------------------------------------------------------

const BATCH = 30;

/** Words that are known well enough to be explained in their own language. */
function undefinedWords(db: Db, langId: number) {
  return db.all("SELECT id, term, meaning FROM words WHERE lang_id = ? AND kind = 'word' AND definition = '' AND meaning <> '' AND stage IN ('confident', 'known') AND assumed = 0 ORDER BY last_review DESC LIMIT ?", langId, BATCH);
}

export function needsDefinitions(db: Db, langId: number): boolean {
  return (currentLevel(db, getLanguage(db, langId))?.reached ?? -1) >= ENOUGH && undefinedWords(db, langId).length >= 10;
}

/** Explains words in the language itself, with words the learner knows. */
export async function writeDefinitions(db: Db, langId: number): Promise<void> {
  const lang = getLanguage(db, langId);
  const batch = undefinedWords(db, langId);
  const out = await ask<{ words: { number: number; definition: string }[] }>(db, {
    quick: true,
    schema: obj({ words: list(obj({ number: { type: 'number' }, definition: str(`In ${lang.name}`) })) }),
    prompt: `Explain each word below in ${lang.name}, for a learner's card.

${learnerProfile(db, lang)}

- One short definition each, up to 12 words, made of words the learner knows. Never use the word itself.
- It must fit the meaning given and tell the word apart from similar ones.
- Return the number of each word.

${batch.map((w, i) => `${i + 1}. ${w.term} = ${w.meaning}`).join('\n')}`,
  });
  db.tx(() => {
    for (const w of out.words) {
      const row = batch[w.number - 1];
      if (row && w.definition.trim() && !w.definition.includes(row.term)) db.run('UPDATE words SET definition = ? WHERE id = ?', w.definition.trim(), row.id);
    }
    // One without a usable definition is left as it is.
    for (const row of batch) db.run("UPDATE words SET definition = '-' WHERE id = ? AND definition = ''", row.id);
  });
}
