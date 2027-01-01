import { pinyin, sentencePinyin } from '../shared/pinyin.ts';
import { pinyinFits } from '../shared/mandarin.ts';
import { toSimplified } from '../shared/hanzi.ts';
import { Db, UserError, type Row } from './db.ts';
import { languageInfo } from './languages.ts';
import { VOICES } from '../shared/voices.ts';
import { keyOf, wordList, type ListWord } from './lists.ts';
import { syncSkills } from './scheduler.ts';
import type { Deck, Difficulty, Language, Level, Media, NewWord, Side, SideState, Stage, StageCounts, Word } from './types.ts';

export const SIDES: Side[] = ['written', 'reading', 'meaning', 'sound', 'picture'];

const media = (r: Row, p: string): Media | null =>
  r[`${p}_kind`] ? { url: `/api/media/${r[`${p}_id`]}`, kind: r[`${p}_kind`], author: r[`${p}_author`], license: r[`${p}_license`], source: r[`${p}_source`] } : null;

export const WORD_SELECT = `SELECT w.*, a.kind AS audio_kind, a.author AS audio_author, a.license AS audio_license, a.source AS audio_source,
  p.kind AS picture_kind, p.author AS picture_author, p.license AS picture_license, p.source AS picture_source
  FROM words w LEFT JOIN media a ON a.id = w.audio_id LEFT JOIN media p ON p.id = w.picture_id`;

export function sideStage(s: Row): Stage {
  if (!s.reps) return 'unknown';
  if (s.state !== 2 || s.stability < CONFIDENT_DAYS) return 'learning';
  return s.stability >= KNOWN_DAYS ? 'known' : 'confident';
}

// Stability is the number of days until the chance of recall drops to 90%.
export const CONFIDENT_DAYS = 7;
export const KNOWN_DAYS = 21; // Anki calls a card "mature" at the same point.

export function toWord(db: Db, r: Row): Word {
  const sides: SideState[] = db
    .all('SELECT * FROM skills WHERE word_id = ? AND active = 1', r.id)
    .map((s) => ({ side: s.side as Side, stage: sideStage(s), due: s.due }))
    .sort((a, b) => SIDES.indexOf(a.side) - SIDES.indexOf(b.side));
  return {
    id: r.id, langId: r.lang_id, kind: r.kind, term: r.term, reading: r.reading, meaning: r.meaning, example: r.example,
    exampleReading: r.example_reading, exampleMeaning: r.example_meaning, notes: r.notes, definition: r.definition === '-' ? '' : r.definition, emoji: r.emoji, stage: r.stage,
    assumed: !!r.assumed, claimed: !!r.claimed, suspended: !!r.suspended, audio: media(r, 'audio'), picture: media(r, 'picture'), sides,
  };
}

export function getWord(db: Db, id: number): Word {
  const row = db.get(`${WORD_SELECT} WHERE w.id = ?`, id);
  if (!row) throw new UserError('That word is no longer in your list.', 404);
  return toWord(db, row);
}

function toLanguage(r: Row): Language {
  return {
    id: r.id, code: r.code, name: r.name, native: r.native, nativeCode: r.native_code, offset: r.offset, newPerDay: r.new_per_day, script: r.script,
    sides: r.sides.split(',').filter((s: string) => SIDES.includes(s as Side)),
  };
}

export function listLanguages(db: Db): Language[] {
  return db.all('SELECT * FROM languages ORDER BY created').map(toLanguage);
}

export function getLanguage(db: Db, id: number): Language {
  const row = db.get('SELECT * FROM languages WHERE id = ?', id);
  if (!row) throw new UserError('That language is not set up.', 404);
  return toLanguage(row);
}

export function addLanguage(db: Db, code: string, nativeCode: string, now = Date.now()): Language {
  const info = languageInfo(code);
  if (!info || !VOICES[code]) throw new UserError('Pentaglot has no voice for that language, so it cannot be learned here yet.');
  const native = languageInfo(nativeCode) ?? languageInfo('en')!;
  db.run(
    'INSERT INTO languages (code, name, native, native_code, created) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING',
    code, info.name, native.name, native.code, now,
  );
  return toLanguage(db.get('SELECT * FROM languages WHERE code = ? AND name = ?', code, info.name)!);
}

export function stageCounts(db: Db, langId: number): StageCounts {
  const counts: StageCounts = { unknown: 0, learning: 0, confident: 0, known: 0 };
  for (const r of db.all("SELECT stage, COUNT(*) AS n FROM words WHERE lang_id = ? AND kind = 'word' AND prepared = 0 GROUP BY 1", langId)) counts[r.stage as Stage] = r.n;
  return counts;
}

export function ensureDeck(db: Db, langId: number, name: string, now = Date.now()): number {
  const clean = name.trim().slice(0, 120) || 'My words';
  db.run('INSERT INTO decks (lang_id, name, created) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', langId, clean, now);
  return db.get('SELECT id FROM decks WHERE lang_id = ? AND name = ?', langId, clean)!.id;
}

export function listDecks(db: Db, langId: number, now = Date.now()): Deck[] {
  return db
    .all(
      `SELECT d.id, d.name, COUNT(w.id) AS words,
        COALESCE(SUM(w.suspended = 0 AND EXISTS (SELECT 1 FROM skills s WHERE s.word_id = w.id AND s.active = 1 AND s.due BETWEEN 1 AND ?)), 0) AS due,
        COALESCE(SUM(w.started = 0 AND w.assumed = 0 AND w.suspended = 0), 0) AS fresh
       FROM decks d LEFT JOIN deck_words dw ON dw.deck_id = d.id LEFT JOIN words w ON w.id = dw.word_id
       WHERE d.lang_id = ? GROUP BY d.id ORDER BY d.created DESC, d.id DESC`,
      now, langId,
    )
    .map((r) => ({ id: r.id, name: r.name, words: r.words, due: r.due, fresh: r.fresh }));
}

const clean = (s: string | undefined) => (s ?? '').normalize('NFC').trim();

let listed: { from: ListWord[]; terms: Set<string> } | null = null;
/** Whether the official Chinese list has a word. */
function isListed(word: string): boolean {
  const from = wordList('zh')?.words ?? [];
  if (listed?.from !== from) listed = { from, terms: new Set(from.map((w) => w.term)) };
  return listed.terms.has(word);
}

/** Fills in a missing Mandarin reading, and replaces one that does not fit the characters. */
export function safeReading(code: string, text: string, reading: string): string {
  if (code !== 'zh' || !/\p{Script=Han}/u.test(text)) return reading;
  return reading && pinyinFits(text, reading) ? reading : [...text].length > 4 || /\P{Script=Han}/u.test(text) ? sentencePinyin(text, isListed) : pinyin(text);
}

/** Tells sentences from words, so sentences are not counted as vocabulary. */
export function looksLikeSentence(term: string): boolean {
  if (/[。！？]$/.test(term) || (/[.!?]$/.test(term) && /\s/.test(term))) return true;
  const cjk = [...term].filter((c) => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(c)).length;
  return cjk > 8 || term.split(/\s+/).length > 5;
}

export interface AddOptions {
  deckId?: number;
  now?: number;
  /** The meaning is a raw dictionary entry. A better one may replace it later. */
  rough?: boolean;
}

/** Chinese is kept in simplified characters and shown in the learner's choice, so both forms are one word. */
const stored = (lang: Language, text: string) => (lang.code === 'zh' ? toSimplified(text) : text);

/**
 * Adds a word, or fills the gaps of the one already there. A word exists once
 * per language however many decks hold it, so its progress is shared.
 */
export function addWord(db: Db, lang: Language, input: NewWord, opts: AddOptions = {}): { id: number; added: boolean } {
  const now = opts.now ?? Date.now();
  const given = clean(input.term);
  const term = stored(lang, given);
  if (!term) throw new UserError('A word needs its written form.');
  const example = stored(lang, clean(input.example));
  const v = {
    reading: safeReading(lang.code, term, clean(input.reading)), meaning: clean(input.meaning), example,
    example_reading: example ? safeReading(lang.code, example, clean(input.exampleReading)) : '', example_meaning: clean(input.exampleMeaning),
    notes: clean(input.notes), emoji: clean(input.emoji), picture_query: clean(input.pictureQuery).slice(0, 100),
    near: (input.near ?? []).map((n) => clean(n).replaceAll('|', '/')).filter(Boolean).slice(0, 5).join(' | '),
  };
  const old = db.get('SELECT * FROM words WHERE lang_id = ? AND term IN (?, ?) ORDER BY term = ? DESC', lang.id, term, given, term);
  let id = old?.id as number | undefined;
  if (id === undefined) {
    id = db.run(
      `INSERT INTO words (lang_id, kind, term, key, reading, meaning, example, example_reading, example_meaning, notes, emoji, picture_query, near, rough, created)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      lang.id, input.kind ?? (looksLikeSentence(term) ? 'sentence' : 'word'), term, keyOf(term, lang.code), v.reading, v.meaning, v.example,
      v.example_reading, v.example_meaning, v.notes, v.emoji, v.picture_query, v.near, opts.rough ? 1 : 0, now,
    ).id;
  } else if (old) {
    const pick = (k: keyof typeof v) => old[k] || v[k];
    const better = old.rough && !opts.rough && v.meaning;
    // The example and its reading and translation belong together, so they are filled as a group.
    const ex = old.example ? old : v;
    db.run(
      `UPDATE words SET reading = ?, meaning = ?, example = ?, example_reading = ?, example_meaning = ?, notes = ?, emoji = ?, picture_query = ?, near = ?, rough = ? WHERE id = ?`,
      pick('reading'), better ? v.meaning : pick('meaning'), ex.example, ex.example_reading, ex.example_meaning, pick('notes'), pick('emoji'),
      pick('picture_query'), pick('near'), better || !opts.rough ? 0 : old.rough, id,
    );
  }
  if (old?.prepared) db.run('UPDATE words SET suspended = 0, prepared = 0 WHERE id = ?', id);
  if (opts.deckId) db.run('INSERT INTO deck_words VALUES (?, ?) ON CONFLICT DO NOTHING', opts.deckId, id);
  syncSkills(db, id, now);
  return { id, added: !old };
}

export function editWord(db: Db, id: number, input: Partial<NewWord>): Word {
  const old = getWord(db, id);
  const lang = getLanguage(db, old.langId);
  const next = { ...old, ...input };
  const term = stored(lang, clean(next.term));
  if (!term) throw new UserError('A word needs its written form.');
  if (db.get('SELECT id FROM words WHERE lang_id = ? AND term = ? AND id <> ?', old.langId, term, id)) throw new UserError(`"${term}" is already in your list.`);
  return db.tx(() => {
    db.run(
      `UPDATE words SET term = ?, key = ?, reading = ?, meaning = ?, example = ?, example_reading = ?, example_meaning = ?, notes = ?, emoji = ?, rough = 0 WHERE id = ?`,
      term, keyOf(term, lang.code), clean(next.reading), clean(next.meaning), clean(next.example), clean(next.exampleReading), clean(next.exampleMeaning), clean(next.notes), clean(next.emoji), id,
    );
    if (term !== old.term || next.meaning !== old.meaning) db.run("UPDATE words SET definition = '', near = '' WHERE id = ?", id);
    if (term !== old.term) db.run("UPDATE words SET audio_id = NULL, audio_hint = '', audio_checked = 0 WHERE id = ?", id);
    syncSkills(db, id);
    return getWord(db, id);
  });
}

/** Marks a word as known without testing it, or starts it over. */
export function assume(db: Db, id: number, known: boolean): void {
  if (known) db.run("UPDATE words SET assumed = 1, stage = 'known', suspended = CASE prepared WHEN 1 THEN 0 ELSE suspended END, prepared = 0 WHERE id = ?", id);
  else {
    db.run("UPDATE words SET assumed = 0, claimed = 0, slips = 0, stage = 'unknown', started = 0, last_review = 0 WHERE id = ?", id);
    db.run('UPDATE skills SET due = 0, stability = 0, difficulty = 0, state = 0, steps = 0, scheduled_days = 0, reps = 0, lapses = 0, last_review = 0 WHERE word_id = ?', id);
  }
}

const DOUBTS = 2; // Misses before a word the learner said they know comes back.

/** "I know this word": it is not asked about any more, and its progress is kept in case it comes back. */
export function claim(db: Db, id: number, now = Date.now()): void {
  assume(db, id, true);
  db.run('UPDATE words SET claimed = ?, slips = 0 WHERE id = ?', now, id);
}

/** Takes "I know this word" back, by choice or after too many misses. */
export function unclaim(db: Db, id: number, now = Date.now()): void {
  const w = db.get('SELECT started FROM words WHERE id = ?', id);
  if (!w?.started) return assume(db, id, false);
  db.run('UPDATE words SET assumed = 0, claimed = 0, slips = 0 WHERE id = ?', id);
  syncSkills(db, id, now);
}

/** What a learner types to confirm that a language's progress should go. */
export const confirmPhrase = (action: 'delete' | 'restart', lang: { name: string }) => `${action} my ${lang.name.replace(/ \(.*/, '')}`;

export function requirePhrase(action: 'delete' | 'restart', lang: Language, typed: unknown): void {
  if (String(typed ?? '').trim().toLowerCase() !== confirmPhrase(action, lang).toLowerCase()) throw new UserError(`Type "${confirmPhrase(action, lang)}" to confirm.`);
}

/** Back to level 0. Decks and their cards stay, all as new. */
export function restart(db: Db, langId: number): void {
  db.tx(() => {
    db.run('DELETE FROM words WHERE lang_id = ? AND assumed = 1 AND id NOT IN (SELECT word_id FROM deck_words)', langId);
    for (const w of db.all('SELECT id FROM words WHERE lang_id = ?', langId)) assume(db, w.id, false);
    db.run('DELETE FROM reviews WHERE word_id IN (SELECT id FROM words WHERE lang_id = ?)', langId);
    db.run('DELETE FROM mixups WHERE a IN (SELECT id FROM words WHERE lang_id = ?)', langId);
    for (const table of ['checkpoints', 'chats', 'texts', 'links', 'steps', 'drawings', 'writings', 'unit_stock']) db.run(`DELETE FROM ${table} WHERE lang_id = ?`, langId);
    // Sentences the app wrote for listening fitted the old level.
    db.run("DELETE FROM words WHERE lang_id = ? AND kind = 'sentence' AND suspended = 1 AND id NOT IN (SELECT word_id FROM deck_words)", langId);
    db.run('UPDATE words SET heard = 0 WHERE lang_id = ?', langId);
    db.run('UPDATE grammar SET done = 0 WHERE lang_id = ?', langId);
    db.run('UPDATE languages SET offset = 0 WHERE id = ?', langId);
    db.run('DELETE FROM settings WHERE key = ?', `best:${langId}`);
  });
}

/** A word turned out harder than its stage says. Brings its weakest side back today, or starts teaching it. */
export function missed(db: Db, id: number, now = Date.now()): void {
  let w = db.get('SELECT assumed, claimed, slips, started FROM words WHERE id = ?', id);
  if (!w) return;
  if (w.claimed) {
    db.run('UPDATE words SET slips = slips + 1 WHERE id = ?', id);
    if (w.slips + 1 < DOUBTS) return;
    unclaim(db, id, now);
    w = { ...w, assumed: 0 };
  }
  if (w.assumed) assume(db, id, false);
  else if (w.started) {
    db.run('UPDATE skills SET due = MIN(due, ?) WHERE id = (SELECT id FROM skills WHERE word_id = ? AND active = 1 AND reps > 0 ORDER BY stability LIMIT 1)', now, id);
    db.run('UPDATE words SET last_review = MIN(last_review, ?) WHERE id = ?', now - 86_400_000, id);
  }
}

export function findWord(db: Db, lang: Language, term: string): Word | null {
  const row = db.get(`${WORD_SELECT} WHERE w.lang_id = ? AND w.key = ? AND w.kind = 'word' ORDER BY w.term = ? DESC`, lang.id, keyOf(term, lang.code), clean(term));
  return row ? toWord(db, row) : null;
}

export function rateLevel(db: Db, langId: number, rating: Difficulty): number {
  const step = { easy: 0.34, right: 0, hard: -0.34 }[rating];
  const next = Math.max(-3, Math.min(3, getLanguage(db, langId).offset + step));
  db.run('UPDATE languages SET offset = ? WHERE id = ?', next, langId);
  return next;
}

// ---- Level -----------------------------------------------------------------

const REACHED = 0.7;

/**
 * Works out the level from the word base each time it is asked, so it moves
 * up as words become solid and down when they are forgotten.
 */
export function currentLevel(db: Db, lang: Language): Level | null {
  const list = wordList(lang.code);
  if (!list) return null;
  const solid = new Set(db.all("SELECT key FROM words WHERE lang_id = ? AND kind = 'word' AND stage IN ('confident', 'known')", lang.id).map((r) => r.key as string));
  const bands = list.bands.map((b) => ({ ...b, known: 0, total: 0 }));
  for (const w of list.words) {
    if (w.band < 0) continue;
    bands[w.band].total++;
    if (solid.has(keyOf(w.term, lang.code))) bands[w.band].known++;
  }
  let reached = -1;
  while (reached + 1 < bands.length && bands[reached + 1].known / bands[reached + 1].total >= REACHED) reached++;
  const next = bands[reached + 1];
  return {
    reached, bands, official: list.official, label: reached < 0 ? 'Level 0' : bands[reached].label, next: next?.label ?? null,
    progress: next ? Math.min(1, next.known / next.total / REACHED) : 1,
  };
}

/**
 * Takes the learner's word that they are at a level: every word up to it
 * counts as known until it is missed. Choosing a lower level takes back only
 * words that were assumed.
 */
export function chooseLevel(db: Db, lang: Language, band: number, unsure: { id: string; meaning?: string }[] = []): void {
  const list = wordList(lang.code);
  if (!list) throw new UserError(`There is no level list for ${lang.name}. Add words you know on the Words page.`);
  const missed = new Map(unsure.map((u) => [keyOf(u.id, lang.code), u.meaning ?? '']));
  // A new card, for a word that the level does not cover.
  const fresh = (w: ListWord) => {
    const { id } = addListWord(db, lang, w);
    if (db.get('SELECT assumed FROM words WHERE id = ?', id)!.assumed) assume(db, id, false);
  };
  db.tx(() => {
    const keep = new Set<string>();
    for (const w of list.words) {
      const key = keyOf(w.term, lang.code);
      // The app's own words come early on the path, so the ones that belong to no level count from the third.
      if ((w.band < 0 ? 2 : w.band) > band) {
        // Above the first level the path starts further on, so the app's own words come as cards instead.
        if (w.starter !== undefined && band > 0) fresh(w);
        continue;
      }
      if (missed.has(key)) {
        fresh({ ...w, meaning: w.meaning || missed.get(key)! });
        continue;
      }
      keep.add(key);
      const known = db.get("SELECT id, started FROM words WHERE lang_id = ? AND key = ? AND kind = 'word'", lang.id, key);
      const id = known?.id ?? addListWord(db, lang, w).id;
      if (!known?.started) assume(db, id, true);
    }
    for (const r of db.all('SELECT id, key FROM words WHERE lang_id = ? AND assumed = 1 AND claimed = 0', lang.id)) {
      if (keep.has(r.key)) continue;
      if (db.get('SELECT 1 AS x FROM deck_words WHERE word_id = ?', r.id)) assume(db, r.id, false);
      else db.run('DELETE FROM words WHERE id = ?', r.id);
    }
    db.run('UPDATE languages SET offset = 0 WHERE id = ?', lang.id);
  });
}

export function addListWord(db: Db, lang: Language, w: ListWord, deckId?: number): { id: number; added: boolean } {
  return addWord(db, lang, { ...w, exampleReading: w.example ? safeReading(lang.code, w.example, '') : '', kind: 'word' }, { deckId, rough: w.starter === undefined });
}
