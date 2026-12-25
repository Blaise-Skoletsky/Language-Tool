import { currentProvider, locate } from './ai/cli.ts';
import { Db, UserError } from './db.ts';
import { openGrammar, type GrammarLesson } from './grammar.ts';
import { needsDefinitions, needsLabels, writeDefinitions, writeLabels } from './labels.ts';
import { bareWords, path, placeWords, prepareWords, unitWords, WRITE_FROM, type PathUnit } from './lessons.ts';
import { unheard, writeListening } from './listening.ts';
import { wordList } from './lists.ts';
import { findTexts, writeTexts } from './reading.ts';
import { dayStart } from './scheduler.ts';
import type { Language } from './types.ts';
import { findWord, getLanguage } from './words.ts';
import { askQuestions, needsQuestions } from './writing.ts';

// Gets things ready before the learner asks for them, and keeps them on this
// computer. The whole unit the learner is on comes first, then the whole next
// one a few lessons before it starts. Each request to the AI makes several
// items, and nothing is made twice.

const EARLY = 2; // With this many lessons left in a unit, the next one is made.
const TEXT_REQUESTS = 2; // For each unit, with BATCH texts each.
const BATCH = 3;
const SENTENCES = 10; // Unheard sentences to keep ready between units.
const FEW_TEXTS = 2;
const READABLE = 0.6; // The share of known words a text from the web needs to be put on the shelf unasked.
export const DAILY = 10; // Extras stop after this many requests a day. Units do not, or one could stay half made.
const MOST = 40; // Nothing goes past this in a day, whatever goes wrong.

interface State {
  running: boolean;
  /** After a failure the AI is left alone for a while. */
  restUntil: number;
  problem: string;
}
const states = new WeakMap<Db, State>();
const stateOf = (db: Db) => states.get(db) ?? states.set(db, { running: false, restUntil: 0, problem: '' }).get(db)!;

export function budget(db: Db, now = Date.now()): { used: number; limit: number } {
  const [day, used] = db.setting('stockUsed').split(':');
  const set = db.setting('stockLimit');
  return { used: Number(day) === dayStart(now) ? Number(used) : 0, limit: set === '' ? DAILY : Number(set) };
}

const spend = (db: Db, now: number) => db.setSetting('stockUsed', `${dayStart(now)}:${budget(db, now).used + 1}`);

const unread = (db: Db, langId: number): number => db.get('SELECT COUNT(*) AS n FROM texts WHERE lang_id = ? AND opened = 0 AND finished IS NULL', langId)!.n;

type Kind = 'words' | 'grammar' | 'listening' | 'texts' | 'web' | 'writing' | 'labels' | 'definitions';
interface Need {
  kind: Kind;
  /** The unit it is for, or 0 for an extra, which the daily limit can hold back. */
  unit: number;
  run: () => Promise<unknown>;
}

const times = (db: Db, langId: number, unit: number, kind: Kind): number => db.get('SELECT times FROM unit_stock WHERE lang_id = ? AND unit = ? AND kind = ?', langId, unit, kind)?.times ?? 0;
const made = (db: Db, langId: number, unit: number, kind: Kind, n = 1) =>
  db.run('INSERT INTO unit_stock VALUES (?, ?, ?, ?) ON CONFLICT (lang_id, unit, kind) DO UPDATE SET times = times + excluded.times', langId, unit, kind, n);

/** The unit the learner is on, and the next one once it is near. */
export function unitsToMake(units: PathUnit[]): PathUnit[] {
  const at = units.findIndex((u) => u.checkpoint !== 'done');
  if (at < 0) return [];
  const left = units[at].lessons.filter((l) => l.state !== 'done').length;
  return units.slice(at, at + (left <= EARLY ? 2 : 1));
}

/** What the version before this one had already made counts for the unit the learner is on. */
function adopt(db: Db, langId: number, unit: number): void {
  if (db.get('SELECT 1 AS x FROM unit_stock WHERE lang_id = ?', langId)) return;
  made(db, langId, unit, 'words', 0);
  if (unheard(db, langId) >= SENTENCES) made(db, langId, unit, 'listening');
  const texts = unread(db, langId);
  if (texts) made(db, langId, unit, 'texts', texts >= 5 ? TEXT_REQUESTS : 1);
  if (db.setting(`searched:${langId}`)) made(db, langId, unit, 'web');
}

function unitNeed(db: Db, root: string, langId: number, u: PathUnit): Need | null {
  const lang = getLanguage(db, langId);
  const { about } = u.place;
  const need = (kind: Kind, run: () => Promise<unknown>): Need => ({ kind, unit: u.number, run });
  const words = u.lessons.flatMap((l) => l.words);
  // Texts about using an app would be help pages.
  const reading = u.topic === 'app' ? '' : about;
  // One more try than needed, for words the AI left out.
  if (bareWords(db, lang, u.number).length && times(db, langId, u.number, 'words') < Math.ceil(words.length / 25) + 1) return need('words', () => prepareWords(db, root, langId, u.number));
  if (!db.get('SELECT 1 AS x FROM grammar WHERE lang_id = ? AND unit = ?', langId, u.number)) return need('grammar', () => openGrammar(db, langId, u.number, u.place, words));
  if (!times(db, langId, u.number, 'listening')) return need('listening', () => writeListening(db, langId, about, words));
  if (times(db, langId, u.number, 'texts') < TEXT_REQUESTS) {
    return need('texts', () => writeTexts(db, langId, reading && `Something about ${reading} that interests an adult. Give each text a different kind: a small story, a surprising fact, a scene from daily life.`, 90, BATCH, Date.now(), words));
  }
  if (u.number >= WRITE_FROM && !times(db, langId, u.number, 'writing')) return need('writing', () => askQuestions(db, langId, about, words));
  if (!times(db, langId, u.number, 'web')) return need('web', () => findTexts(db, langId, reading, Date.now(), READABLE));
  return null;
}

/** What to make next, or null when enough is ready. */
function nextNeed(db: Db, root: string, langId: number, units: PathUnit[]): Need | null {
  const [now, next] = unitsToMake(units);
  if (now) adopt(db, langId, now.number);
  const extra = (kind: Kind, run: () => Promise<unknown>): Need => ({ kind, unit: 0, run });
  const about = now?.place.about ?? '';
  const immersed = db.setting('immersion') !== '0';
  const unit = (now && unitNeed(db, root, langId, now)) ?? (next && unitNeed(db, root, langId, next));
  if (unit) return unit;
  if (immersed && needsLabels(db, root, langId)) return extra('labels', () => writeLabels(db, root, langId));
  if (unheard(db, langId) < SENTENCES) return extra('listening', () => writeListening(db, langId, about));
  if (needsQuestions(db, langId)) return extra('writing', () => askQuestions(db, langId, about));
  if (unread(db, langId) < FEW_TEXTS) return extra('texts', () => writeTexts(db, langId, '', 90, BATCH));
  if (immersed && needsDefinitions(db, langId)) return extra('definitions', () => writeDefinitions(db, langId));
  return null;
}

const unitsOf = (db: Db, langId: number): PathUnit[] => (wordList(getLanguage(db, langId).code) ? path(db, langId).units : []);

/** Makes everything that is missing in the background, one request at a time. Safe to call often. */
export function topUp(db: Db, root: string, langId: number): void {
  const state = stateOf(db);
  const lang = getLanguage(db, langId);
  if (db.setting('stockLimit') !== '0') for (const u of unitsToMake(unitsOf(db, langId))) if (lang.nativeCode === 'en') placeWords(db, lang, u.number);
  if (state.running || Date.now() < state.restUntil) return;
  const provider = currentProvider(db);
  if (!locate(provider, db.setting(`${provider}Path`))) return;
  state.running = true;
  state.problem = '';
  (async () => {
    // The limit also ends the loop if the AI keeps returning less than asked for.
    for (;;) {
      const { used, limit } = budget(db);
      if (db.closed || !limit || used >= MOST) return;
      const need = nextNeed(db, root, langId, unitsOf(db, langId));
      if (!need || (!need.unit && used >= limit)) return;
      spend(db, Date.now());
      try {
        await need.run();
      } catch (e) {
        // A search can find nothing. The texts the AI writes do not depend on it.
        if (need.kind !== 'web') throw e;
      }
      if (db.closed) return;
      if (need.unit) made(db, langId, need.unit, need.kind);
    }
  })().catch((e) => {
    state.restUntil = Date.now() + 20 * 60_000;
    state.problem = e instanceof UserError ? e.message : 'Something went wrong. The app tries again in 20 minutes.';
  }).finally(() => (state.running = false));
}

export interface Sound {
  text: string;
  /** Set for a single word, which is said by its reading. */
  word?: boolean;
  reading?: string;
}

/** Every sound a unit needs. */
function soundsOf(db: Db, lang: Language, unit: number, first: boolean): Sound[] {
  const words = unitWords(db, lang, unit).map((w) => findWord(db, lang, w.term)).filter((w) => w !== null);
  const kept = db.get('SELECT body FROM grammar WHERE lang_id = ? AND unit = ?', lang.id, unit);
  const grammar = kept ? (JSON.parse(kept.body) as Pick<GrammarLesson, 'examples' | 'exercises'>) : { examples: [], exercises: [] };
  // Sentences and texts are not tied to a unit, so all that wait belong to the first.
  const waiting = !first ? [] : [
    ...db.all("SELECT term FROM words WHERE lang_id = ? AND kind = 'sentence' AND heard = 0 AND audio_id IS NULL AND suspended = 1 LIMIT 40", lang.id).map((r) => r.term as string),
    ...db.all("SELECT body, url FROM texts WHERE lang_id = ? AND opened = 0 AND finished IS NULL ORDER BY id LIMIT 12", lang.id)
      // Texts from the web can be long, so only their first lines are made ahead.
      .flatMap((r) => (JSON.parse(r.body).sentences as { text: string }[]).slice(0, r.url ? 4 : undefined).map((s) => s.text)),
    ...db.all("SELECT question FROM writings WHERE lang_id = ? AND answer = '' LIMIT 10", lang.id).map((r) => r.question as string),
  ];
  const texts = [
    ...words.map((w) => w.example), ...grammar.examples.map((e) => e.text),
    ...grammar.exercises.map((e) => (e.kind === 'gap' ? e.prompt.replace('___', e.answer) : e.answer)), ...waiting,
  ];
  return [...words.filter((w) => !w.audio).map((w) => ({ text: w.term, word: true, reading: w.reading })), ...[...new Set(texts)].filter(Boolean).map((text) => ({ text }))];
}

/** Sounds that are not on this computer yet. */
function missingSounds(db: Db, lang: Language, all: Sound[]): Sound[] {
  const have = new Set(db.all('SELECT text FROM clips WHERE lang = ?', lang.code).map((r) => r.text));
  const people = new Set(db.all("SELECT text FROM clips WHERE lang = ? AND file <> ''", `person:${lang.code}`).map((r) => r.text));
  return all.filter((s) => (s.word ? !people.has(s.text) && !have.has(s.reading && lang.code === 'zh' ? `${s.text} [${s.reading}]` : s.text) : !have.has(s.text)));
}

/** The next sounds for the page to make in quiet moments. */
export function soundsAhead(db: Db, langId: number, count = 12): Sound[] {
  const lang = getLanguage(db, langId);
  const units = unitsToMake(unitsOf(db, langId));
  const all = units.length ? units.flatMap((u, i) => soundsOf(db, lang, u.number, !i)) : soundsOf(db, lang, 0, true);
  return missingSounds(db, lang, all).slice(0, count);
}

export interface UnitReady {
  unit: number;
  parts: { name: 'Words' | 'Grammar' | 'Listen' | 'Read' | 'Write' | 'Sound'; done: number; total: number }[];
}

/** How much of each unit is on this computer. */
export function unitsReady(db: Db, langId: number): { units: UnitReady[]; preparing: boolean; problem: string } {
  const lang = getLanguage(db, langId);
  const units = unitsToMake(unitsOf(db, langId)).map((u, i): UnitReady => {
    const total = unitWords(db, lang, u.number).length;
    const sounds = soundsOf(db, lang, u.number, !i);
    const n = (kind: Kind, of: number) => Math.min(of, times(db, langId, u.number, kind));
    return {
      unit: u.number,
      parts: [
        { name: 'Words', done: total - bareWords(db, lang, u.number).length, total },
        { name: 'Grammar', done: db.get('SELECT 1 AS x FROM grammar WHERE lang_id = ? AND unit = ?', langId, u.number) ? 1 : 0, total: 1 },
        { name: 'Listen', done: n('listening', 1), total: 1 },
        { name: 'Read', done: n('texts', TEXT_REQUESTS), total: TEXT_REQUESTS },
        ...(u.number >= WRITE_FROM ? [{ name: 'Write' as const, done: n('writing', 1), total: 1 }] : []),
        { name: 'Sound', done: sounds.length - missingSounds(db, lang, sounds).length, total: sounds.length },
      ],
    };
  });
  return { units, preparing: preparing(db), problem: stateOf(db).problem };
}

export const preparing = (db: Db): boolean => stateOf(db).running;

/** For tests. */
export async function settled(db: Db): Promise<void> {
  while (stateOf(db).running) await new Promise((r) => setTimeout(r, 20));
}
