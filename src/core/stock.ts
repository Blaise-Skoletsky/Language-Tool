import { currentProvider, locate } from './ai/cli.ts';
import { Db } from './db.ts';
import { openGrammar } from './grammar.ts';
import { needsDefinitions, needsLabels, writeDefinitions, writeLabels } from './labels.ts';
import { needsDescribing, path, prepareLesson, type PathUnit } from './lessons.ts';
import { unheard, writeListening } from './listening.ts';
import { wordList } from './lists.ts';
import { findTexts, writeTexts } from './reading.ts';
import { askQuestions, needsQuestions } from './writing.ts';
import { dayStart } from './scheduler.ts';
import { getLanguage } from './words.ts';

// Gets things ready before the learner asks for them, and keeps them on this
// computer. Each request to the AI makes several items, nothing is made twice,
// and a daily limit protects the learner's plan.

const TEXTS = 5; // Unread texts to keep ready, and how many a finished lesson adds.
const MOST_TEXTS = 10;
const SENTENCES = 10; // Unheard sentences to keep ready.
const BATCH = 3; // Texts written per request.
const REAL = 2; // How many of the texts should come from the web.
export const DAILY = 10;

interface State {
  running: boolean;
  /** After a failure the AI is left alone for a while. */
  restUntil: number;
}
const states = new WeakMap<Db, State>();
const stateOf = (db: Db) => states.get(db) ?? states.set(db, { running: false, restUntil: 0 }).get(db)!;

export function budget(db: Db, now = Date.now()): { used: number; limit: number } {
  const [day, used] = db.setting('stockUsed').split(':');
  const set = db.setting('stockLimit');
  return { used: Number(day) === dayStart(now) ? Number(used) : 0, limit: set === '' ? DAILY : Number(set) };
}

const spend = (db: Db, now: number) => db.setSetting('stockUsed', `${dayStart(now)}:${budget(db, now).used + 1}`);

const unread = (db: Db, langId: number, web: boolean): number =>
  db.get(`SELECT COUNT(*) AS n FROM texts WHERE lang_id = ? AND opened = 0 AND finished IS NULL AND url ${web ? '<>' : '='} ''`, langId)!.n;

/** What to make next, or null when enough is ready. */
export function nextNeed(db: Db, root: string, langId: number, units: PathUnit[]): { kind: 'labels' | 'definitions' | 'lesson' | 'writing' | 'listening' | 'grammar' | 'texts' | 'web'; run: (root: string) => Promise<unknown> } | null {
  const lesson = units.flatMap((u) => u.lessons).find((l) => l.state === 'open');
  if (lesson && needsDescribing(db, langId, lesson.number)) return { kind: 'lesson', run: (root) => prepareLesson(db, root, langId, lesson.number) };
  const unit = units.find((u) => u.checkpoint !== 'done');
  const about = unit?.place.about ?? '';
  if (db.setting('immersion') !== '0' && needsLabels(db, root, langId)) return { kind: 'labels', run: () => writeLabels(db, root, langId) };
  if (unheard(db, langId) < SENTENCES) return { kind: 'listening', run: () => writeListening(db, langId, about) };
  if (unit && !db.get('SELECT 1 AS x FROM grammar WHERE lang_id = ? AND unit = ?', langId, unit.number)) return { kind: 'grammar', run: () => openGrammar(db, langId, unit.number, unit.place) };
  if (needsQuestions(db, langId)) return { kind: 'writing', run: () => askQuestions(db, langId, about) };
  const goal = Number(db.setting(`texts:${langId}`)) || TEXTS;
  const [own, web] = [unread(db, langId, false), unread(db, langId, true)];
  // One request makes several, so a single missing text can wait.
  if (goal - own - web < 2 && own >= 2) {
    return db.setting('immersion') !== '0' && needsDefinitions(db, langId) ? { kind: 'definitions', run: () => writeDefinitions(db, langId) } : null;
  }
  // A search that brought nothing readable is not repeated the same day.
  if (web < REAL && Number(db.setting(`searched:${langId}`)) < dayStart(Date.now())) {
    return { kind: 'web', run: () => (db.setSetting(`searched:${langId}`, String(Date.now())), findTexts(db, langId, about)) };
  }
  return { kind: 'texts', run: () => writeTexts(db, langId, about && `Something about ${about} that interests an adult. Give each text a different kind: a small story, a surprising fact, a scene from daily life.`, 90, BATCH) };
}

/** Raises the number of texts to keep ready after a finished lesson. */
export function lessonFinished(db: Db, langId: number): void {
  db.setSetting(`texts:${langId}`, String(Math.min(MOST_TEXTS, unread(db, langId, false) + unread(db, langId, true) + TEXTS)));
}

/** Tops everything up in the background, one request at a time. Safe to call often. */
export function topUp(db: Db, root: string, langId: number): void {
  const state = stateOf(db);
  if (state.running || Date.now() < state.restUntil) return;
  const provider = currentProvider(db);
  if (!locate(provider, db.setting(`${provider}Path`))) return;
  state.running = true;
  (async () => {
    // The limit also ends the loop if the AI keeps returning less than asked for.
    for (;;) {
      const { used, limit } = budget(db);
      if (db.closed || used >= limit) return;
      const lang = getLanguage(db, langId);
      const need = nextNeed(db, root, langId, wordList(lang.code) ? path(db, langId).units : []);
      if (!need) return;
      spend(db, Date.now());
      try {
        await need.run(root);
      } catch (e) {
        // The search runs once a day. The texts the AI writes do not depend on it.
        if (need.kind !== 'web') throw e;
      }
    }
  })().catch(() => {
    state.restUntil = Date.now() + 20 * 60_000;
  }).finally(() => (state.running = false));
}

export const preparing = (db: Db): boolean => stateOf(db).running;

/** For tests. */
export async function settled(db: Db): Promise<void> {
  while (stateOf(db).running) await new Promise((r) => setTimeout(r, 20));
}
