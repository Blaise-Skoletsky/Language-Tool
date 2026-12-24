import { Db, UserError } from './db.ts';
import { pay } from './game.ts';
import { topicFor } from './grammar.ts';
import { keyOf, listFor, wordList, type ListWord } from './lists.ts';
import { describeWords } from './decks.ts';
import { canDraw } from './draw.ts';
import { queueMedia } from './media.ts';
import { start } from './scheduler.ts';
import { addListWord, currentLevel, findWord, getLanguage, getWord, missed } from './words.ts';
import type { Language, Side, Word } from './types.ts';

// Lessons walk through the level lists, eight words at a time. A lesson counts
// as done when its words have been started, so the word base decides where the
// learner is on the path, and a placement test moves them along it.

const LESSON = 8;
const PER_UNIT = 5; // A checkpoint closes every five lessons.

export type StepKind = 'draw' | 'listen' | 'grammar' | 'read' | 'talk';

/** A part of a unit that is not a word lesson. None of them holds up the path. */
export interface PathStep {
  kind: StepKind;
  /** Comes after this many of the unit's word lessons. */
  after: number;
  title: string;
  state: 'done' | 'skipped' | 'open' | 'locked';
}

export interface PathUnit {
  number: number;
  band: string;
  lessons: { number: number; words: string[]; state: 'done' | 'open' | 'locked' }[];
  steps: PathStep[];
  checkpoint: 'done' | 'open' | 'locked';
  /** Where the unit's grammar topic stands in its level. */
  place: { band: number; index: number; label: string };
}

function lessonWords(db: Db, lang: Language): ListWord[][] {
  const list = listFor(lang);
  if (!list) throw new UserError(`There are no lessons for ${lang.name} yet. Make a deck instead.`);
  const skipped = new Set(db.all('SELECT key FROM skipped WHERE lang_id = ?', lang.id).map((r) => r.key));
  const out: ListWord[][] = [];
  const first = list.words.filter((w) => w.starter !== undefined).sort((a, b) => a.starter! - b.starter!);
  for (let b = 0; b < list.bands.length; b++) {
    const words = [...(b ? [] : first), ...list.words.filter((w) => w.band === b && w.starter === undefined)];
    // Slices are cut before skipped words are dropped, so lessons never shift under the learner.
    for (let i = 0; i < words.length; i += LESSON) out.push(words.slice(i, i + LESSON).filter((w) => !skipped.has(keyOf(w.term, lang.code))));
  }
  return out;
}

export function path(db: Db, langId: number, all = false): { units: PathUnit[]; current: number; total: number } {
  const lang = getLanguage(db, langId);
  const lessons = lessonWords(db, lang);
  const begun = new Map(db.all("SELECT key, assumed, stage FROM words WHERE lang_id = ? AND kind = 'word' AND stage <> 'unknown'", langId).map((r) => [r.key as string, !!r.assumed]));
  const passed = new Set(db.all('SELECT number FROM checkpoints WHERE lang_id = ?', langId).map((r) => r.number));
  const labels = wordList(lang.code)!.bands.map((b) => b.label);
  const units: PathUnit[] = [];
  const steps = new Map(db.all('SELECT unit, kind, state FROM steps WHERE lang_id = ?', langId).map((r) => [`${r.unit} ${r.kind}`, r.state as 'done' | 'skipped']));
  const topics = new Map(db.all('SELECT unit, title FROM grammar WHERE lang_id = ?', langId).map((r) => [r.unit as number, r.title as string]));
  const inBand = new Map<number, number>();
  let open = true;
  for (let u = 0; u * PER_UNIT < lessons.length; u++) {
    const own = lessons.slice(u * PER_UNIT, (u + 1) * PER_UNIT);
    const keys = own.flat().map((w) => keyOf(w.term, lang.code));
    const band = Math.max(0, own.flat()[0]?.band ?? 0);
    const index = inBand.get(band) ?? 0;
    inBand.set(band, index + 1);
    const unit: PathUnit = { number: u + 1, band: labels[band], lessons: [], steps: [], checkpoint: 'locked', place: { band, index, label: labels[band] } };
    own.forEach((words, i) => {
      const done = words.every((w) => begun.has(keyOf(w.term, lang.code)));
      unit.lessons.push({ number: u * PER_UNIT + i + 1, words: words.map((w) => w.term), state: done ? 'done' : open ? 'open' : 'locked' });
      if (!done) open = false;
    });
    for (const [kind, after] of ORDER) {
      if (kind === 'draw' && !canDraw(lang.code)) continue;
      const reached = after <= unit.lessons.filter((l) => l.state === 'done').length;
      unit.steps.push({
        kind, after, title: kind === 'grammar' ? topics.get(u + 1) ?? topicFor(lang.code, band, index).split(' | ')[0] : '',
        state: steps.get(`${u + 1} ${kind}`) ?? (reached ? 'open' : 'locked'),
      });
    }
    const placed = keys.filter((k) => begun.get(k)).length >= keys.length / 2; // The test or the chosen level covered this unit.
    if (passed.has(u + 1) || (placed && unit.lessons.every((l) => l.state === 'done'))) unit.checkpoint = 'done';
    else {
      if (open) unit.checkpoint = 'open';
      open = false;
    }
    units.push(unit);
  }
  const at = units.findIndex((u) => u.checkpoint !== 'done');
  const current = at < 0 ? units.length - 1 : at;
  return { units: all ? units : units.slice(Math.max(0, current - 1), current + 3), current: current + 1, total: units.length };
}

const ORDER: [StepKind, number][] = [['draw', 1], ['listen', 2], ['grammar', 3], ['read', 4], ['talk', 5]];

export function markStep(db: Db, langId: number, unit: number, kind: string, state: string): void {
  if (!ORDER.some(([k]) => k === kind) || !['done', 'skipped'].includes(state)) throw new UserError('Unknown step.');
  // Doing a step later still counts, and skipping one that is done changes nothing.
  db.run("INSERT INTO steps VALUES (?, ?, ?, ?) ON CONFLICT (lang_id, unit, kind) DO UPDATE SET state = excluded.state WHERE steps.state <> 'done'", langId, unit, kind, state);
}

/** Describes the words of the next lesson ahead of time. They stay out of the cards until the lesson is opened. */
export async function prepareLesson(db: Db, root: string, langId: number, number: number): Promise<void> {
  const lang = getLanguage(db, langId);
  const words = lessonWords(db, lang)[number - 1] ?? [];
  const missing = words.filter((w) => !findWord(db, lang, w.term));
  const bare = missing.filter((w) => !w.meaning || !w.example);
  if (!bare.length) return;
  await describeWords(db, root, lang, bare, null);
  db.tx(() => {
    for (const w of bare) {
      const made = findWord(db, lang, w.term);
      if (made) db.run("UPDATE words SET prepared = 1, suspended = 1 WHERE id = ? AND started = 0 AND assumed = 0 AND id NOT IN (SELECT word_id FROM deck_words)", made.id);
      else if (!w.meaning) db.run('INSERT INTO skipped VALUES (?, ?) ON CONFLICT DO NOTHING', langId, keyOf(w.term, lang.code));
    }
  });
}

export function needsDescribing(db: Db, langId: number, number: number): boolean {
  const lang = getLanguage(db, langId);
  return (lessonWords(db, lang)[number - 1] ?? []).some((w) => (!w.meaning || !w.example) && !findWord(db, lang, w.term));
}

/** Gets a lesson's words ready. Lists without meanings need the AI for this. */
export async function openLesson(db: Db, root: string, langId: number, number: number): Promise<{ words: Word[] }> {
  const lang = getLanguage(db, langId);
  const words = lessonWords(db, lang)[number - 1];
  if (!words) throw new UserError('That lesson does not exist.', 404);
  const unit = path(db, langId).units.flatMap((u) => u.lessons).find((l) => l.number === number);
  if (unit?.state === 'locked') throw new UserError('Finish the lessons before this one first.');
  const bare = words.filter((w) => !w.meaning && !findWord(db, lang, w.term)?.meaning);
  if (bare.length) {
    await describeWords(db, root, lang, bare, null);
    const missing = bare.filter((w) => !findWord(db, lang, w.term));
    for (const w of missing) db.run('INSERT INTO skipped VALUES (?, ?) ON CONFLICT DO NOTHING', langId, keyOf(w.term, lang.code));
  } else {
    db.tx(() => words.forEach((w) => findWord(db, lang, w.term) ?? addListWord(db, lang, w)));
    // Examples make the lesson better, but it can start without them.
    const thin = words.filter((w) => !findWord(db, lang, w.term)?.example);
    if (thin.length) describeWords(db, root, lang, thin, null).catch(() => {});
  }
  const found = words.map((w) => findWord(db, lang, w.term)).filter((w) => w !== null);
  for (const w of found) db.run('UPDATE words SET prepared = 0, suspended = 0 WHERE id = ? AND prepared = 1', w.id);
  const ready = found.map((w) => getWord(db, w.id));
  queueMedia(db, ready.filter((w) => !w.audio).map((w) => w.id));
  return { words: ready };
}

export function finishLesson(db: Db, langId: number, wordIds: number[], now = Date.now()): { coins: number } {
  return db.tx(() => {
    let begun = 0;
    for (const id of wordIds) {
      const w = getWord(db, id);
      if (w.langId !== langId || w.assumed || w.stage !== 'unknown') continue;
      start(db, id, w.sides[Math.floor(Math.random() * w.sides.length)].side as Side, now);
      begun++;
    }
    return { coins: begun ? pay(db, langId, 'lesson', now) : 0 };
  });
}

/** Words for a checkpoint: a mix from its five lessons. */
export function openCheckpoint(db: Db, langId: number, number: number): { words: Word[] } {
  const lang = getLanguage(db, langId);
  const words = lessonWords(db, lang).slice((number - 1) * PER_UNIT, number * PER_UNIT).flat();
  const found = words.map((w) => findWord(db, lang, w.term)).filter((w) => w !== null && !!w.meaning) as Word[];
  if (!found.length) throw new UserError('Finish the lessons of this unit first.');
  return { words: found.sort(() => Math.random() - 0.5).slice(0, 15) };
}

export function finishCheckpoint(db: Db, langId: number, number: number, results: { id: number; correct: boolean }[], now = Date.now()) {
  const right = results.filter((r) => r.correct).length;
  const passed = results.length > 0 && right / results.length >= 0.8;
  return db.tx(() => {
    for (const r of results) if (!r.correct) missed(db, r.id, now);
    let coins = 0;
    if (passed) {
      const first = db.run('INSERT INTO checkpoints VALUES (?, ?, ?) ON CONFLICT DO NOTHING', langId, number, now).changes > 0;
      if (first) coins = pay(db, langId, 'checkpoint', now);
    }
    return { passed, right, of: results.length, coins };
  });
}

/** Pays once for each level reached, however it was reached after the first look. */
export function noteLevel(db: Db, langId: number, now = Date.now()): string | null {
  const level = currentLevel(db, getLanguage(db, langId));
  if (!level) return null;
  const key = `best:${langId}`;
  const best = db.setting(key);
  if (best !== '' && level.reached <= Number(best)) return null;
  db.setSetting(key, String(level.reached));
  if (best === '') return null;
  pay(db, langId, 'level', now);
  return level.label;
}
