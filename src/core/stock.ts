import { currentProvider, locate, NAMES } from './ai/cli.ts';
import { Db, UserError } from './db.ts';
import { openGrammar, type GrammarLesson } from './grammar.ts';
import { needsDefinitions, needsLabels, writeDefinitions, writeLabels } from './labels.ts';
import { bareWords, path, placeWords, prepareWords, teachPassed, WRITE_FROM, type PathUnit, type StepKind } from './lessons.ts';
import { nextToHear, unheard, writeListening } from './listening.ts';
import { wordList } from './lists.ts';
import { findTexts, writeTexts } from './reading.ts';
import { dayStart } from './scheduler.ts';
import { chatTurns, prepareChat, waitingChat } from './tutor.ts';
import type { Language } from './types.ts';
import { findWord, getLanguage } from './words.ts';
import { askQuestions, needsQuestions } from './writing.ts';

// Gets things ready before the learner asks for them, and keeps them on this
// computer. The whole unit the learner is on comes first, then the whole next
// one a few lessons before it starts. Each request to the AI makes several
// items, and nothing is made twice.

const EARLY = 3; // With this many lessons left in a unit, the next one is made.
const TEXTS = [2, 3]; // Texts in each request for a unit. The first is small, so that something can be read soon.
const BATCH = 3; // Texts in a request between units.
const SENTENCES = 10; // Unheard sentences to keep ready between units.
const FEW_TEXTS = 2;
const READABLE = 0.6; // The share of known words a text from the web needs to be put on the shelf unasked.
export const DAILY = 10; // Extras stop after this many requests a day. Units do not, or one could stay half made.
const MOST = 100; // Nothing goes past this in a day, whatever goes wrong.
const LANES = 3; // Requests at the same time.
const REST = [1, 5, 20]; // Minutes to wait after one, two and more failures in a row.

interface State {
  /** The language on screen. Requests are always for this one, so a new language never waits for the last. */
  langId: number;
  /** What is being made now. */
  busy: Set<string>;
  lanes: number;
  /** In a row. After two, the trouble is not one bad reply, so everything rests. */
  failures: number;
  /** Items that went wrong, and when to try them again. The others go on without them. */
  failed: Map<string, number>;
  restUntil: number;
  problem: string;
  /** Sounds that could not be made since the app was opened. Nothing waits for them. */
  silent: Set<string>;
}
const states = new WeakMap<Db, State>();
const stateOf = (db: Db) => states.get(db) ?? states.set(db, { langId: 0, busy: new Set(), lanes: 0, failures: 0, failed: new Map(), restUntil: 0, problem: '', silent: new Set() }).get(db)!;

export function budget(db: Db, now = Date.now()): { used: number; limit: number } {
  const [day, used] = db.setting('stockUsed').split(':');
  const set = db.setting('stockLimit');
  return { used: Number(day) === dayStart(now) ? Number(used) : 0, limit: set === '' ? DAILY : Number(set) };
}

const spend = (db: Db, now: number) => db.setSetting('stockUsed', `${dayStart(now)}:${budget(db, now).used + 1}`);

const unread = (db: Db, langId: number): number => db.get('SELECT COUNT(*) AS n FROM texts WHERE lang_id = ? AND opened = 0 AND finished IS NULL', langId)!.n;

type Kind = 'words' | 'grammar' | 'listening' | 'texts' | 'talk' | 'web' | 'writing' | 'labels' | 'definitions';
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

function grammarNeed(db: Db, langId: number, u: PathUnit): Need | null {
  if (db.get('SELECT 1 AS x FROM grammar WHERE lang_id = ? AND unit = ?', langId, u.number)) return null;
  return { kind: 'grammar', unit: u.number, run: () => openGrammar(db, langId, u.number, u.place, u.lessons.flatMap((l) => l.words)) };
}

/** One more try than needed, for words the AI left out. */
const wordTries = (u: PathUnit): number => Math.ceil(u.lessons.flatMap((l) => l.words).length / 25) + 1;

/** Everything a unit still misses. What the learner reaches first, and would have to wait for, comes first. */
function unitNeeds(db: Db, root: string, langId: number, u: PathUnit): Need[] {
  const lang = getLanguage(db, langId);
  const { about } = u.place;
  const needs: (Need | null)[] = [];
  const need = (kind: Kind, run: () => Promise<unknown>) => needs.push({ kind, unit: u.number, run });
  const words = u.lessons.flatMap((l) => l.words);
  // Texts about using an app would be help pages.
  const reading = u.topic === 'app' ? '' : about;
  needs.push(grammarNeed(db, langId, u));
  if (bareWords(db, lang, u.number).length && times(db, langId, u.number, 'words') < wordTries(u)) need('words', () => prepareWords(db, root, langId, u.number));
  if (!times(db, langId, u.number, 'listening')) need('listening', () => writeListening(db, langId, about, words));
  const count = TEXTS[times(db, langId, u.number, 'texts')];
  if (count) {
    need('texts', () => writeTexts(db, langId, reading && `Something about ${reading} that interests an adult. Give each text a different kind: a small story, a surprising fact, a scene from daily life.`, 90, count, Date.now(), words));
  }
  if (!times(db, langId, u.number, 'talk')) need('talk', () => prepareChat(db, langId, u.title));
  if (u.number >= WRITE_FROM && !times(db, langId, u.number, 'writing')) need('writing', () => askQuestions(db, langId, about, words));
  if (!times(db, langId, u.number, 'web')) need('web', () => findTexts(db, langId, reading, Date.now(), READABLE));
  return needs.filter((n) => n !== null);
}

/** What to make, in order. Empty when enough is ready. */
function allNeeds(db: Db, root: string, langId: number, units: PathUnit[]): Need[] {
  const [now, next] = unitsToMake(units);
  const about = now?.place.about ?? '';
  const immersed = db.setting('immersion') !== '0';
  // The path shows units around this one, and after a level test some of their grammar can be opened too.
  const around = units.filter((u) => u !== now && u.steps.some((s) => s.kind === 'grammar' && s.state === 'open')).map((u) => grammarNeed(db, langId, u));
  const forUnits = [...(now ? unitNeeds(db, root, langId, now) : []), ...around, ...(next ? unitNeeds(db, root, langId, next) : [])].filter((n) => n !== null);
  if (forUnits.length) return forUnits;
  const needs: Need[] = [];
  const extra = (kind: Kind, run: () => Promise<unknown>) => needs.push({ kind, unit: 0, run });
  if (immersed && needsLabels(db, root, langId)) extra('labels', () => writeLabels(db, root, langId));
  if (unheard(db, langId) < SENTENCES) extra('listening', () => writeListening(db, langId, about));
  if (needsQuestions(db, langId)) extra('writing', () => askQuestions(db, langId, about));
  if (unread(db, langId) < FEW_TEXTS) extra('texts', () => writeTexts(db, langId, '', 90, BATCH));
  if (immersed && needsDefinitions(db, langId)) extra('definitions', () => writeDefinitions(db, langId));
  return needs;
}

const unitsOf = (db: Db, langId: number): PathUnit[] => (wordList(getLanguage(db, langId).code) ? path(db, langId).units : []);

/** Makes everything that is missing in the background, a few requests at a time. Safe to call often. */
export function topUp(db: Db, root: string, langId: number): void {
  const state = stateOf(db);
  const lang = getLanguage(db, langId);
  state.langId = langId;
  // Up to 0.5.1 a level test could tick off the listening of a unit without a sentence being written.
  if (!db.get("SELECT 1 AS x FROM words WHERE lang_id = ? AND kind = 'sentence'", langId)) db.run("DELETE FROM unit_stock WHERE lang_id = ? AND kind = 'listening'", langId);
  if (lang.nativeCode === 'en' && wordList(lang.code)) teachPassed(db, lang);
  if (db.setting('stockLimit') !== '0') for (const u of unitsToMake(unitsOf(db, langId))) if (lang.nativeCode === 'en') placeWords(db, lang, u.number);
  if (Date.now() < state.restUntil) return;
  const provider = currentProvider(db);
  if (!locate(provider, db.setting(`${provider}Path`))) return;
  while (state.lanes < LANES) {
    state.lanes++;
    lane(db, root, state).finally(() => state.lanes--);
  }
}

function failed(db: Db, root: string, state: State, key: string, e: unknown): void {
  const minutes = REST[Math.min(state.failures++, REST.length - 1)];
  const until = Date.now() + minutes * 60_000;
  state.failed.set(key, until);
  if (state.failures > 1) state.restUntil = until;
  state.problem = e instanceof UserError ? e.message : `Something went wrong. The app tries again in ${minutes === 1 ? 'a minute' : `${minutes} minutes`}.`;
  setTimeout(() => {
    if (!db.closed && db.get('SELECT 1 AS x FROM languages WHERE id = ?', state.langId)) topUp(db, root, state.langId);
  }, minutes * 60_000 + 50).unref();
}

/** Keeps the last requests with their time and problem, to find out later why something was not ready. */
function note(db: Db, need: Need, began: number, e?: unknown): void {
  const log = JSON.parse(db.setting('stockLog') || '[]') as object[];
  const entry = { at: new Date(began).toISOString(), unit: need.unit, kind: need.kind, seconds: Math.round((Date.now() - began) / 1000), ...(e ? { problem: String((e as Error).message ?? e).slice(0, 200) } : {}) };
  db.setSetting('stockLog', JSON.stringify([...log.slice(-39), entry]));
}

async function lane(db: Db, root: string, state: State): Promise<void> {
  // The limit also ends the loop if the AI keeps returning less than asked for.
  for (;;) {
    if (db.closed || Date.now() < state.restUntil) return;
    const langId = state.langId;
    if (!db.get('SELECT 1 AS x FROM languages WHERE id = ?', langId)) return;
    const { used, limit } = budget(db);
    if (!limit || used >= MOST) return;
    const key = (n: Need) => `${langId} ${n.unit} ${n.kind}`;
    const need = allNeeds(db, root, langId, unitsOf(db, langId)).find((n) => !state.busy.has(key(n)) && (state.failed.get(key(n)) ?? 0) <= Date.now());
    if (!need || (!need.unit && used >= limit)) return;
    spend(db, Date.now());
    const own = key(need);
    state.busy.add(own);
    const began = Date.now();
    try {
      await need.run();
      if (db.closed) return;
      note(db, need, began);
      state.failures = 0;
      state.failed.delete(own);
      if (!state.failed.size) state.problem = '';
    } catch (e) {
      // A search can find nothing. The texts the AI writes do not depend on it.
      if (db.closed) return;
      note(db, need, began, e);
      if (need.kind !== 'web') {
        failed(db, root, state, own, e);
        continue;
      }
    } finally {
      state.busy.delete(own);
    }
    if (db.closed) return;
    if (need.unit && db.get('SELECT 1 AS x FROM languages WHERE id = ?', langId)) made(db, langId, need.unit, need.kind);
  }
}

export interface Sound {
  text: string;
  /** Set for a single word, which is said by its reading. */
  word?: boolean;
  reading?: string;
}

/** A part of a unit as the roadmap shows it, with the sounds it plays first. */
interface Part {
  key: `lesson ${number}` | StepKind;
  /** What it needs from the AI is on this computer. */
  written: boolean;
  /** The kind of request that is still to come for it. */
  kind: Kind;
  sounds: Sound[];
}

const sentence = (text: string): Sound => ({ text });

/** The parts of a unit that are still to do, in the order of the path. */
function partsOf(db: Db, lang: Language, u: PathUnit, first: boolean): Part[] {
  const parts: Part[] = [];
  const bare = new Map(bareWords(db, lang, u.number).map((w) => [w.term, w]));
  const tried = times(db, lang.id, u.number, 'words') >= wordTries(u);
  const had = (kind: Kind) => times(db, lang.id, u.number, kind) > 0;
  for (let i = 0; i <= u.lessons.length; i++) {
    for (const s of u.steps.filter((x) => x.after === i && x.state !== 'done')) {
      const part = (kind: Kind, written: boolean, sounds: string[] = []) => parts.push({ key: s.kind, written, kind, sounds: sounds.filter(Boolean).map(sentence) });
      if (s.kind === 'draw') part('words', true);
      else if (s.kind === 'grammar') {
        const kept = db.get('SELECT body FROM grammar WHERE lang_id = ? AND unit = ?', lang.id, u.number);
        const g = kept && (JSON.parse(kept.body) as Pick<GrammarLesson, 'examples' | 'exercises'>);
        part('grammar', !!g, g ? [...g.examples.map((e) => e.text), ...g.exercises.map((e) => (e.kind === 'gap' ? e.prompt.replace('___', e.answer) : e.answer))] : []);
      } else if (s.kind === 'listen') part('listening', had('listening'), had('listening') && first ? nextToHear(db, lang.id).filter((x) => !x.audio).map((x) => x.text) : []);
      else if (s.kind === 'read') {
        // The one at the top of the list.
        const top = db.get("SELECT body FROM texts WHERE lang_id = ? AND url = '' AND opened = 0 AND finished IS NULL ORDER BY id DESC", lang.id);
        // Once all were opened they are still there to read, so nothing is on its way.
        part('texts', had('texts'), top && had('texts') ? (JSON.parse(top.body).sentences as { text: string }[]).map((x) => x.text) : []);
      } else if (s.kind === 'talk') {
        const chat = waitingChat(db, lang.id, u.title);
        part('talk', had('talk'), chat === null ? [] : chatTurns(db, chat).map((t) => t.text));
      } else {
        const q = db.get("SELECT question FROM writings WHERE lang_id = ? AND answer = '' ORDER BY id", lang.id);
        part('writing', had('writing'), had('writing') && q ? [q.question] : []);
      }
    }
    const l = u.lessons[i];
    if (!l || l.state === 'done') continue;
    const words = l.words.map((t) => findWord(db, lang, t)).filter((w) => w !== null);
    // A lesson can start without examples when the AI kept leaving them out.
    // Words that the list describes in full are put in place first, or their sounds would not be counted.
    const placed = words.length > 0 || !budget(db).limit;
    const written = placed && l.words.every((t) => !bare.has(t) || (tried && !!bare.get(t)!.meaning));
    parts.push({
      key: `lesson ${l.number}`, written, kind: 'words',
      sounds: [...words.filter((w) => !w.audio).map((w) => ({ text: w.term, word: true, reading: w.reading })), ...words.filter((w) => w.example).map((w) => sentence(w.example))],
    });
  }
  return parts;
}

/** Sounds that no part starts with: the rest of the texts, sentences and questions. */
function laterSounds(db: Db, lang: Language): Sound[] {
  return [
    ...db.all("SELECT term FROM words WHERE lang_id = ? AND kind = 'sentence' AND heard = 0 AND audio_id IS NULL AND suspended = 1 LIMIT 40", lang.id).map((r) => r.term as string),
    ...db.all('SELECT body, url FROM texts WHERE lang_id = ? AND opened = 0 AND finished IS NULL ORDER BY id DESC LIMIT 12', lang.id)
      // Texts from the web can be long, so only their first lines are made ahead.
      .flatMap((r) => (JSON.parse(r.body).sentences as { text: string }[]).slice(0, r.url ? 4 : undefined).map((s) => s.text)),
    ...db.all("SELECT question FROM writings WHERE lang_id = ? AND answer = '' LIMIT 10", lang.id).map((r) => r.question as string),
  ].filter(Boolean).map(sentence);
}

const soundName = (lang: Language, s: Sound): string => (s.word && s.reading && lang.code === 'zh' ? `${s.text} [${s.reading}]` : s.text);

/** Tells which sounds are not on this computer yet. */
function missing(db: Db, lang: Language): (s: Sound) => boolean {
  const have = new Set(db.all('SELECT text FROM clips WHERE lang = ?', lang.code).map((r) => r.text));
  const people = new Set(db.all("SELECT text FROM clips WHERE lang = ? AND file <> ''", `person:${lang.code}`).map((r) => r.text));
  const { silent } = stateOf(db);
  return (s) => !have.has(soundName(lang, s)) && !(s.word && people.has(s.text)) && !silent.has(`${lang.code}|${s.text}`);
}

/** Notes sounds that could not be made, so that the rest goes on and nothing waits for them. They are tried again the next time the app opens. */
export const noSound = (db: Db, lang: Language, texts: string[]): void => texts.forEach((t) => stateOf(db).silent.add(`${lang.code}|${t}`));

/** The next sounds for the page to make in quiet moments. What the learner reaches first comes first. */
export function soundsAhead(db: Db, langId: number, count = 40): Sound[] {
  const lang = getLanguage(db, langId);
  const [now, next] = unitsToMake(unitsOf(db, langId));
  const sounds = (u: PathUnit | undefined, first: boolean) => (u ? partsOf(db, lang, u, first).flatMap((p) => p.sounds) : []);
  const seen = new Set<string>();
  const isMissing = missing(db, lang);
  return [...sounds(now, true), ...sounds(next, false), ...laterSounds(db, lang)]
    .filter((s) => isMissing(s) && !seen.has(soundName(lang, s)) && seen.add(soundName(lang, s))).slice(0, count);
}

export interface PartReady {
  key: Part['key'];
  /** Its content is saved. Only sounds can still be missing. */
  written: boolean;
  /** Being written at this moment. */
  making: boolean;
  /** Sounds on this computer, out of those it plays. */
  sounds: number;
  of: number;
}

export interface UnitReady {
  unit: number;
  parts: PartReady[];
}

export interface Ready {
  /** The units that are being made ready. */
  units: UnitReady[];
  preparing: boolean;
  /** Why nothing is being made, or what went wrong last. */
  problem: string;
}

/** What of each unit is on this computer. */
export function unitsReady(db: Db, langId: number): Ready {
  const lang = getLanguage(db, langId);
  const state = stateOf(db);
  const isMissing = missing(db, lang);
  const units = unitsToMake(unitsOf(db, langId)).map((u, i): UnitReady => ({
    unit: u.number,
    parts: partsOf(db, lang, u, !i).map((p) => ({
      key: p.key, written: p.written, making: !p.written && state.busy.has(`${langId} ${u.number} ${p.kind}`),
      sounds: p.sounds.filter((s) => !isMissing(s)).length, of: p.sounds.length,
    })),
  }));
  return { units, preparing: preparing(db), problem: obstacle(db) };
}

function obstacle(db: Db): string {
  const { used, limit } = budget(db);
  const provider = currentProvider(db);
  if (!limit) return 'Preparing lessons ahead is turned off in Settings.';
  if (!locate(provider, db.setting(`${provider}Path`))) return `${NAMES[provider]} was not found on this computer. Open Settings to connect it.`;
  if (used >= MOST) return 'The app has made a lot today. It goes on tomorrow.';
  return stateOf(db).problem;
}

export const preparing = (db: Db): boolean => stateOf(db).lanes > 0;

/** For tests. */
export async function settled(db: Db): Promise<void> {
  while (stateOf(db).lanes) await new Promise((r) => setTimeout(r, 20));
}
