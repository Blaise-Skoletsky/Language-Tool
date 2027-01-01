import { Db, UserError } from './db.ts';
import { pay } from './game.ts';
import { topicFor } from './grammar.ts';
import { keyOf, listFor, wordList, type ListWord } from './lists.ts';
import { describeWords } from './decks.ts';
import { canDraw } from './draw.ts';
import { queueMedia } from './media.ts';
import { start } from './scheduler.ts';
import { addListWord, currentLevel, findWord, getLanguage, getWord, missed } from './words.ts';
import { TOPICS, type Topic } from '../shared/topics.ts';
import { quizzes } from './options.ts';
import type { Language, Quiz, Side, Word } from './types.ts';

// Lessons walk through the level lists, eight words at a time. A lesson counts
// as done when its words have been started, so the word base decides where the
// learner is on the path, and a placement test moves them along it.

const LESSON = 8;
const PER_UNIT = 5; // A checkpoint closes every five lessons.

export type StepKind = 'draw' | 'listen' | 'grammar' | 'read' | 'talk' | 'write';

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
  place: { band: number; index: number; label: string; about: string };
  /** What most of its words are about, or null for a mix. */
  topic: Topic | null;
  title: string;
}

// The hand-made first units have their own order, and these topics. The last one
// teaches the words of the app itself, so that its labels can change language.
const STARTER_TOPICS: Record<string, Topic[]> = { zh: ['people', 'app'], fr: ['people', 'home', 'app'] };
const REACH = 400; // How far ahead a unit looks for words on its topic.

interface Group {
  topic: Topic | null;
  words: ListWord[];
}

/**
 * Cuts the words of a level into units that are about something. A unit takes
 * words on one topic from the next few hundred, and fills up with the most
 * common words still waiting, so the useful ones are never far off.
 */
export function groupByTopic(words: ListWord[], sizes: (index: number) => number, before: (Topic | null)[] = []): Group[] {
  const left = [...words];
  // The last unit on each topic. The units before these count down from -1.
  const used = new Map<Topic, number>();
  before.forEach((t, i) => t && used.set(t, i - before.length));
  const out: Group[] = [];
  while (left.length) {
    const size = sizes(out.length);
    const near = left.slice(0, REACH);
    const count = new Map<Topic, number>();
    for (const w of near) if (w.topic) count.set(w.topic, (count.get(w.topic) ?? 0) + 1);
    // The longer ago a topic had its turn, the better its chances.
    const wait = (t: Topic) => Math.min(8, out.length - (used.get(t) ?? -8));
    const most = Math.round(size * 0.6);
    const worth = ([t, n]: [Topic, number]) => Math.min(n, most) * wait(t);
    const topic = [...count].filter(([t, n]) => n >= size / 5 && wait(t) > 2).sort((a, b) => worth(b) - worth(a))[0]?.[0] ?? null;
    const on = topic ? near.filter((w) => w.topic === topic).slice(0, most) : [];
    const taken = new Set(on);
    const rest = left.filter((w) => !taken.has(w)).slice(0, size - on.length);
    for (const w of rest) taken.add(w);
    // Every lesson of the unit gets its share of both.
    const mixed: ListWord[] = [];
    for (let i = 0; i < on.length + rest.length; i++) {
      const due = (i + 1) * (on.length / (on.length + rest.length));
      const from = mixed.filter((w) => w.topic === topic && on.includes(w)).length < Math.round(due) ? on : rest;
      mixed.push((from.find((w) => !mixed.includes(w)) ?? (from === on ? rest : on).find((w) => !mixed.includes(w)))!);
    }
    if (topic) used.set(topic, out.length);
    out.push({ topic, words: mixed });
    left.splice(0, left.length, ...left.filter((w) => !taken.has(w)));
  }
  return out;
}

const courses = new WeakMap<ListWord[], { words: number[]; topics: (Topic | null)[]; breaks: number[] }>();

/** The order of a whole course: positions in the word list, where lessons end, and the topic of each unit. */
function course(code: string) {
  const list = wordList(code)!;
  const kept = courses.get(list.words);
  if (kept) return kept;
  const at = new Map(list.words.map((w, i) => [w, i]));
  const words: number[] = [];
  const breaks: number[] = []; // Lessons end here. The last one of a level can be short.
  const topics: (Topic | null)[] = [];
  const add = (group: ListWord[], topic: Topic | null) => {
    const unit = Math.floor(breaks.length / PER_UNIT);
    if (topics[unit] === undefined || group.length > (PER_UNIT * LESSON) / 2) topics[unit] = topic;
    for (let i = 0; i < group.length; i += LESSON) {
      words.push(...group.slice(i, i + LESSON).map((w) => at.get(w)!));
      breaks.push(words.length);
    }
  };
  const first = list.words.filter((w) => w.starter !== undefined).sort((a, b) => a.starter! - b.starter!);
  for (let i = 0; i < first.length; i += PER_UNIT * LESSON) add(first.slice(i, i + PER_UNIT * LESSON), STARTER_TOPICS[code]?.[i / (PER_UNIT * LESSON)] ?? null);
  for (let b = 0; b < list.bands.length; b++) {
    // The first unit of a level finishes the one the last level left open.
    const open = PER_UNIT - (breaks.length % PER_UNIT);
    for (const g of groupByTopic(list.words.filter((w) => w.band === b && w.starter === undefined), (i) => (i ? PER_UNIT : open) * LESSON, [...topics])) add(g.words, g.topic);
  }
  const made = { words, topics, breaks };
  courses.set(list.words, made);
  return made;
}

function lessonWords(db: Db, lang: Language): ListWord[][] {
  const list = listFor(lang);
  if (!list) throw new UserError(`There are no lessons for ${lang.name} yet. Make a deck instead.`);
  const skipped = new Set(db.all('SELECT key FROM skipped WHERE lang_id = ?', lang.id).map((r) => r.key));
  const { words, breaks } = course(lang.code);
  // Lessons are cut before skipped words are dropped, so they never shift under the learner.
  return breaks.map((end, i) => words.slice(breaks[i - 1] ?? 0, end).map((n) => list.words[n]).filter((w) => !skipped.has(keyOf(w.term, lang.code))));
}

export function path(db: Db, langId: number, all = false): { units: PathUnit[]; current: number; total: number } {
  const lang = getLanguage(db, langId);
  const lessons = lessonWords(db, lang);
  const begun = new Map(db.all("SELECT key, assumed AND NOT claimed AS assumed FROM words WHERE lang_id = ? AND kind = 'word' AND stage <> 'unknown'", langId).map((r) => [r.key as string, !!r.assumed]));
  const passed = new Set(db.all('SELECT number FROM checkpoints WHERE lang_id = ?', langId).map((r) => r.number));
  const labels = wordList(lang.code)!.bands.map((b) => b.label);
  const units: PathUnit[] = [];
  const steps = new Map(db.all('SELECT unit, kind, state FROM steps WHERE lang_id = ?', langId).map((r) => [`${r.unit} ${r.kind}`, r.state as 'done' | 'skipped']));
  const topics = new Map(db.all('SELECT unit, title FROM grammar WHERE lang_id = ?', langId).map((r) => [r.unit as number, r.title as string]));
  const inBand = new Map<number, number>();
  const topicOf = course(lang.code).topics;
  // The test or the chosen level covers a unit when it covers half of its words, and then everything before it too.
  const covers = (words: ListWord[]) => words.length > 0 && words.filter((w) => begun.get(keyOf(w.term, lang.code))).length >= words.length / 2;
  let covered = 0;
  for (let u = 0; u * PER_UNIT < lessons.length; u++) if (covers(lessons.slice(u * PER_UNIT, (u + 1) * PER_UNIT).flat())) covered = u + 1;
  let open = true;
  for (let u = 0; u * PER_UNIT < lessons.length; u++) {
    const own = lessons.slice(u * PER_UNIT, (u + 1) * PER_UNIT);
    const band = Math.max(0, own.flat()[0]?.band ?? 0);
    const index = inBand.get(band) ?? 0;
    inBand.set(band, index + 1);
    const topic = topicOf[u] ?? null;
    const unit: PathUnit = { number: u + 1, band: labels[band], lessons: [], steps: [], checkpoint: 'locked', place: { band, index, label: labels[band], about: topic ? TOPICS[topic].about : '' }, topic, title: topic ? TOPICS[topic].title : '' };
    own.forEach((words, i) => {
      // A word missed in the level test comes back as a card. It must not send the learner back to its lesson.
      const done = covers(words) || words.every((w) => begun.has(keyOf(w.term, lang.code)));
      unit.lessons.push({ number: u * PER_UNIT + i + 1, words: words.map((w) => w.term), state: done ? 'done' : open ? 'open' : 'locked' });
      // After a word list changes, a unit that was passed can hold new words. They must not close the units after it.
      if (!done && u >= covered && !passed.has(u + 1)) open = false;
    });
    for (const [kind, after] of ORDER) {
      if ((kind === 'draw' && !canDraw(lang.code)) || (kind === 'write' && u + 1 < WRITE_FROM)) continue;
      const reached = after <= unit.lessons.filter((l) => l.state === 'done').length;
      unit.steps.push({
        kind, after, title: kind === 'grammar' ? topics.get(u + 1) ?? topicFor(lang.code, band, index).split(' | ')[0] : '',
        state: steps.get(`${u + 1} ${kind}`) ?? (reached ? 'open' : 'locked'),
      });
    }
    if (passed.has(u + 1) || u < covered) unit.checkpoint = 'done';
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

const ORDER: [StepKind, number][] = [['draw', 1], ['listen', 2], ['grammar', 3], ['read', 4], ['talk', 5], ['write', 5]];
export const WRITE_FROM = 3; // Writing joins in once two units of words are there to write with.

export function markStep(db: Db, langId: number, unit: number, kind: string, state: string): void {
  if (!ORDER.some(([k]) => k === kind) || !['done', 'skipped'].includes(state)) throw new UserError('Unknown step.');
  // Doing a step later still counts, and skipping one that is done changes nothing.
  db.run("INSERT INTO steps VALUES (?, ?, ?, ?) ON CONFLICT (lang_id, unit, kind) DO UPDATE SET state = excluded.state WHERE steps.state <> 'done'", langId, unit, kind, state);
}

const BATCH = 25; // Words described with one request.

export const unitWords = (db: Db, lang: Language, unit: number): ListWord[] => lessonWords(db, lang).slice((unit - 1) * PER_UNIT, unit * PER_UNIT).flat();

/** Words of a unit that still need a meaning or an example, in the order of its lessons. */
export const bareWords = (db: Db, lang: Language, unit: number): ListWord[] => unitWords(db, lang, unit).filter((w) => (!w.meaning || !w.example) && !findWord(db, lang, w.term));

/** Marks words that wait for their lesson. They stay out of the cards until it is opened. */
const wait = (db: Db, id: number) => db.run('UPDATE words SET prepared = 1, suspended = 1 WHERE id = ? AND started = 0 AND assumed = 0 AND id NOT IN (SELECT word_id FROM deck_words)', id);

/** Puts the words of a unit that the list describes in full into the word base, so that their sounds can be fetched. */
export function placeWords(db: Db, lang: Language, unit: number): void {
  const fresh = unitWords(db, lang, unit).filter((w) => w.meaning && w.example && !findWord(db, lang, w.term));
  const ids = db.tx(() => fresh.map((w) => addListWord(db, lang, w).id));
  db.tx(() => ids.forEach((id) => wait(db, id)));
  if (ids.length) queueMedia(db, ids);
}

/**
 * A chosen level can start the path after the units that teach the app's own
 * words. Those that the level did not cover come as cards, or they would never be taught.
 */
export function teachPassed(db: Db, lang: Language): void {
  const { current } = path(db, lang.id);
  const waiting = lessonWords(db, lang).slice(0, (current - 1) * PER_UNIT).flat().filter((w) => {
    if (w.starter === undefined) return false;
    const known = db.get("SELECT prepared FROM words WHERE lang_id = ? AND key = ? AND kind = 'word'", lang.id, keyOf(w.term, lang.code));
    return !known || known.prepared;
  });
  if (waiting.length) db.tx(() => waiting.forEach((w) => addListWord(db, lang, w)));
}

const describing = new Map<string, Promise<void>>();

/** Describes the next words of a unit ahead of time. */
export function prepareWords(db: Db, root: string, langId: number, unit: number): Promise<void> {
  const key = `${db.dir}|${langId}|${unit}`;
  if (!describing.has(key)) describing.set(key, describeNext(db, root, langId, unit).finally(() => describing.delete(key)));
  return describing.get(key)!;
}

async function describeNext(db: Db, root: string, langId: number, unit: number): Promise<void> {
  const lang = getLanguage(db, langId);
  const bare = bareWords(db, lang, unit).slice(0, BATCH);
  if (!bare.length) return;
  await describeWords(db, root, lang, bare, null);
  db.tx(() => {
    for (const w of bare) {
      const made = findWord(db, lang, w.term);
      if (made) wait(db, made.id);
      else if (!w.meaning) db.run('INSERT INTO skipped VALUES (?, ?) ON CONFLICT DO NOTHING', langId, keyOf(w.term, lang.code));
    }
  });
}

/** Gets a lesson's words ready. Lists without meanings need the AI for this. */
export async function openLesson(db: Db, root: string, langId: number, number: number): Promise<{ words: Word[]; quizzes: Record<number, Quiz> }> {
  const lang = getLanguage(db, langId);
  const words = lessonWords(db, lang)[number - 1];
  if (!words) throw new UserError('That lesson does not exist.', 404);
  const unit = path(db, langId).units.flatMap((u) => u.lessons).find((l) => l.number === number);
  if (unit?.state === 'locked') throw new UserError('Finish the lessons before this one first.');
  const undescribed = () => words.filter((w) => !w.meaning && !findWord(db, lang, w.term)?.meaning);
  // The same words may be on their way already. Asking for them again would take as long and cost twice.
  if (undescribed().length) await describing.get(`${db.dir}|${langId}|${Math.ceil(number / PER_UNIT)}`)?.catch(() => {});
  const skipped = new Set(db.all('SELECT key FROM skipped WHERE lang_id = ?', langId).map((r) => r.key));
  const bare = undescribed().filter((w) => !skipped.has(keyOf(w.term, lang.code)));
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
  return { words: ready, quizzes: quizzes(db, lang, ready) };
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
export function openCheckpoint(db: Db, langId: number, number: number): { words: Word[]; quizzes: Record<number, Quiz> } {
  const lang = getLanguage(db, langId);
  const found = lessonWords(db, lang).slice((number - 1) * PER_UNIT, number * PER_UNIT).flat().map((w) => findWord(db, lang, w.term)).filter((w) => w !== null && !!w.meaning) as Word[];
  if (!found.length) throw new UserError('Finish the lessons of this unit first.');
  const words = found.sort(() => Math.random() - 0.5).slice(0, 15);
  return { words, quizzes: quizzes(db, lang, words) };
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
