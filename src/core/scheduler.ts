import { fsrs, generatorParameters, Rating as R, State, type Card, type Grade } from 'ts-fsrs';
import { Db, UserError, type Row } from './db.ts';
import { getLanguage, getWord, sideStage, SIDES, toWord, WORD_SELECT } from './words.ts';
import type { Rating, Side, StudyCard, Word } from './types.ts';

// FSRS is the scheduler that Anki ships. The learning steps are Anki's defaults.
const engineWith = (enable_fuzz: boolean) =>
  fsrs(generatorParameters({ enable_fuzz, request_retention: 0.9, learning_steps: ['1m', '10m'], relearning_steps: ['10m'] }));
const engine = engineWith(true);
const steady = engineWith(false);

const DAY = 86_400_000;
const LEARN_AHEAD = 20 * 60_000; // As in Anki: show a waiting card early if nothing else is left.
const FIELDS = ['due', 'stability', 'difficulty', 'state', 'steps', 'scheduled_days', 'reps', 'lapses', 'last_review'] as const;

/** Study days start at 4 am, so a late session counts for the day it began. */
export function dayStart(now: number): number {
  const d = new Date(now);
  if (d.getHours() < 4) d.setDate(d.getDate() - 1);
  d.setHours(4, 0, 0, 0);
  return d.getTime();
}

export function dayEnd(now: number): number {
  const d = new Date(dayStart(now));
  d.setDate(d.getDate() + 1);
  return d.getTime();
}

/** Languages the app can speak by itself. Others need a recording for the sound side. */
export const SPOKEN = new Set(['zh', 'fr', 'en', 'es', 'it', 'pt', 'hi']);

/** Keeps the word's sides in step with what the card can show, then opens the next side if it is time. */
export function syncSkills(db: Db, wordId: number, now = Date.now()): void {
  const w = db.get('SELECT w.*, l.sides, l.code FROM words w JOIN languages l ON l.id = w.lang_id WHERE w.id = ?', wordId);
  if (!w) return;
  const has: Record<Side, boolean> = {
    written: true,
    reading: w.kind === 'word' && !!w.reading && w.reading !== w.term,
    meaning: w.kind === 'word' && !!w.meaning,
    sound: !!w.audio_id || SPOKEN.has(w.code),
    picture: w.kind === 'word' && !!(w.picture_id || w.emoji),
  };
  const wanted = (w.sides as string).split(',');
  let active = SIDES.filter((s) => has[s] && wanted.includes(s));
  if (!active.length) active = ['written'];
  for (const s of active) db.run('INSERT INTO skills (word_id, side) VALUES (?, ?) ON CONFLICT (word_id, side) DO UPDATE SET active = 1', wordId, s);
  db.run(`UPDATE skills SET active = 0 WHERE word_id = ? AND side NOT IN (${active.map(() => '?').join(',')})`, wordId, ...active);
  settle(db, wordId, now);
}

/**
 * Opens the next side once the ones already started have left the learning
 * steps, and works out the word's stage. A word is only as strong as its
 * weakest side, so knowing the English alone never makes it "known".
 */
function settle(db: Db, wordId: number, now: number): void {
  const w = db.get('SELECT started, assumed FROM words WHERE id = ?', wordId)!;
  const skills = db.all('SELECT * FROM skills WHERE word_id = ? AND active = 1', wordId);
  if (w.assumed) return;
  let stage = 'unknown';
  if (w.started) {
    const waiting = skills.filter((s) => s.state === 0 && s.due === 0);
    if (waiting.length && skills.every((s) => s.state === 2 || waiting.includes(s))) {
      const next = waiting[Math.floor(Math.random() * waiting.length)];
      db.run('UPDATE skills SET due = ? WHERE id = ?', dayEnd(now), next.id);
    }
    const stages = skills.map(sideStage);
    stage = stages.includes('unknown') || stages.includes('learning') ? 'learning' : stages.includes('confident') ? 'confident' : 'known';
  }
  db.run('UPDATE words SET stage = ? WHERE id = ?', stage, wordId);
}

function toCard(r: Row, now: number): Card {
  return {
    due: new Date(r.due || now), stability: r.stability, difficulty: r.difficulty, elapsed_days: 0, scheduled_days: r.scheduled_days,
    learning_steps: r.steps, reps: r.reps, lapses: r.lapses, state: r.state as State, last_review: r.last_review ? new Date(r.last_review) : undefined,
  } as Card;
}

/** Marks a new word as introduced. Its first side is tested a minute later. */
export function start(db: Db, wordId: number, side: Side, now = Date.now()): Word {
  return db.tx(() => {
    const s = db.get('SELECT s.* FROM skills s JOIN words w ON w.id = s.word_id WHERE s.word_id = ? AND s.side = ? AND s.active = 1 AND w.started = 0', wordId, side);
    if (!s) throw new UserError('That word has already been started.');
    db.run('UPDATE skills SET due = ? WHERE id = ?', now + 60_000, s.id);
    db.run('UPDATE words SET started = ?, assumed = 0 WHERE id = ?', now, wordId);
    settle(db, wordId, now);
    return getWord(db, wordId);
  });
}

export function review(db: Db, wordId: number, side: Side, rating: Rating, mode = 'cards', now = Date.now()): Word {
  if (![1, 2, 3, 4].includes(rating)) throw new UserError('Pick Again, Hard, Good or Easy.');
  return db.tx(() => {
    const row = db.get('SELECT * FROM skills WHERE word_id = ? AND side = ?', wordId, side);
    const w = db.get('SELECT * FROM words WHERE id = ?', wordId);
    if (!row || !w) throw new UserError('That word is no longer in your list.', 404);
    const c = engine.next(toCard(row, now), new Date(now), rating as Grade).card;
    const before = { ...Object.fromEntries(FIELDS.map((f) => [f, row[f]])), word: { started: w.started, last_review: w.last_review, assumed: w.assumed }, open: db.all('SELECT id FROM skills WHERE word_id = ? AND due > 0', wordId).map((s) => s.id) };
    db.run('INSERT INTO reviews (word_id, side, ts, rating, mode, before) VALUES (?, ?, ?, ?, ?, ?)', wordId, side, now, rating, mode, JSON.stringify(before));
    db.run(
      `UPDATE skills SET due = ?, stability = ?, difficulty = ?, state = ?, steps = ?, scheduled_days = ?, reps = ?, lapses = ?, last_review = ? WHERE id = ?`,
      c.due.getTime(), c.stability, c.difficulty, c.state, c.learning_steps, c.scheduled_days, c.reps, c.lapses, now, row.id,
    );
    db.run('UPDATE words SET started = CASE started WHEN 0 THEN ? ELSE started END, assumed = 0, last_review = ? WHERE id = ?', now, now, wordId);
    settle(db, wordId, now);
    return getWord(db, wordId);
  });
}

/** Takes back the last flashcard answer. */
export function undo(db: Db, langId: number, now = Date.now()): { wordId: number; side: Side } {
  return db.tx(() => {
    const last = db.get(`SELECT r.* FROM reviews r JOIN words w ON w.id = r.word_id WHERE w.lang_id = ? AND r.mode = 'cards' ORDER BY r.id DESC LIMIT 1`, langId);
    if (!last || last.ts < now - DAY) throw new UserError('There is nothing to undo.');
    if (db.get('SELECT 1 AS x FROM reviews WHERE word_id = ? AND id > ?', last.word_id, last.id)) {
      throw new UserError('That word has been practised elsewhere since, so the answer stays.');
    }
    const b = JSON.parse(last.before);
    db.run(`UPDATE skills SET ${FIELDS.map((f) => `${f} = ?`).join(', ')} WHERE word_id = ? AND side = ?`, ...FIELDS.map((f) => b[f]), last.word_id, last.side);
    // Close a side that this answer had opened.
    db.run(`UPDATE skills SET due = 0 WHERE word_id = ? AND reps = 0 AND id NOT IN (${b.open.map(() => '?').join(',') || 'NULL'})`, last.word_id, ...b.open);
    db.run('UPDATE words SET started = ?, last_review = ?, assumed = ? WHERE id = ?', b.word.started, b.word.last_review, b.word.assumed, last.word_id);
    db.run('DELETE FROM reviews WHERE id = ?', last.id);
    const stages = db.all('SELECT * FROM skills WHERE word_id = ? AND active = 1', last.word_id).map(sideStage);
    const stage = !b.word.started ? 'unknown' : stages.some((s) => s === 'unknown' || s === 'learning') ? 'learning' : stages.includes('confident') ? 'confident' : 'known';
    db.run('UPDATE words SET stage = ? WHERE id = ?', stage, last.word_id);
    return { wordId: last.word_id, side: last.side };
  });
}

function span(ms: number): string {
  if (ms < 3_600_000) return `${Math.max(1, Math.round(ms / 60_000))} min`;
  if (ms < DAY) return `${Math.round(ms / 3_600_000)} h`;
  const days = Math.round(ms / DAY);
  if (days < 31) return `${days} d`;
  if (days < 365) return `${(days / 30.4).toFixed(1)} mo`;
  return `${(days / 365).toFixed(1)} y`;
}

function intervals(skill: Row, now: number): Record<Rating, string> {
  const p = steady.repeat(toCard(skill, now), new Date(now));
  const at = (g: Grade) => span(p[g].card.due.getTime() - now);
  return { 1: at(R.Again), 2: at(R.Hard), 3: at(R.Good), 4: at(R.Easy) };
}

/** What each side asks the learner to say. The word itself has to be spoken for three of the five. */
const SAY: Record<Side, StudyCard['say']> = {
  written: ['word', 'meaning'], reading: ['meaning'], meaning: ['word'], sound: ['meaning'], picture: ['word'],
};

export interface NextOptions {
  deckId?: number;
  /** No speaking possible right now. Sides that need the word said stay due for later. */
  quiet?: boolean;
  now?: number;
}

export function nextCard(db: Db, langId: number, opts: NextOptions = {}): StudyCard | { done: true; nextDue: number | null; newLeft: number; waiting: number } {
  const now = opts.now ?? Date.now();
  const lang = getLanguage(db, langId);
  const scope = opts.deckId ? 'AND w.id IN (SELECT word_id FROM deck_words WHERE deck_id = ?)' : '';
  const extra = opts.deckId ? [opts.deckId] : [];
  const loud = "s.side NOT IN ('meaning', 'picture')";
  const words = `FROM words w WHERE w.lang_id = ? AND w.suspended = 0 AND w.assumed = 0 ${scope}`;
  const skills = `FROM skills s JOIN words w ON w.id = s.word_id WHERE w.lang_id = ? AND w.suspended = 0 AND w.assumed = 0 AND s.active = 1 ${scope}`;
  const args = [langId, ...extra];
  const quiet = opts.quiet ? `AND ${loud}` : '';
  const one = (where: string, ...more: number[]) => db.get(`SELECT s.* ${skills} ${quiet} AND ${where} ORDER BY s.due LIMIT 1`, ...args, ...more);
  const count = (from: string, where: string, ...more: number[]) => db.get(`SELECT COUNT(*) AS n ${from} AND ${where}`, ...args, ...more)!.n as number;

  const today = dayStart(now);
  const end = dayEnd(now);
  const introduced = db.get('SELECT COUNT(*) AS n FROM words WHERE lang_id = ? AND started >= ?', langId, today)!.n as number;
  const allowance = Math.max(0, lang.newPerDay - introduced);
  const unseen = count(words, 'w.started = 0');
  // Two sides of one word are never tested on the same day. The first would give the second away.
  const REVIEW_DUE = 's.state = 2 AND s.due BETWEEN 1 AND ? AND w.last_review < ?';
  const LEARN_DUE = 's.state <> 2 AND s.due BETWEEN 1 AND ?';
  const counts = {
    fresh: Math.min(allowance, unseen),
    learning: count(skills, LEARN_DUE, end - 1),
    review: count(skills, REVIEW_DUE, end - 1, today),
  };

  const learning = one(LEARN_DUE, now);
  const due = one(REVIEW_DUE, end - 1, today);
  const newWord = counts.fresh > 0 ? db.get(`SELECT w.id ${words} AND w.started = 0 ORDER BY w.id LIMIT 1`, ...args) : undefined;
  // Mix new words evenly through the reviews.
  const reviewed = db.get(`SELECT COUNT(DISTINCT r.word_id) AS n FROM reviews r JOIN words w ON w.id = r.word_id WHERE w.lang_id = ? AND r.ts >= ? AND w.started < ?`, langId, today, today)!.n as number;
  const newTurn = newWord && (!due || (introduced + 1) * (counts.review + reviewed) <= (reviewed + 1) * (counts.fresh + introduced));

  const card = (skill: Row, intro: boolean): StudyCard => {
    const word = toWord(db, db.get(`${WORD_SELECT} WHERE w.id = ?`, skill.word_id)!);
    let say = SAY[skill.side as Side];
    if (!word.meaning) say = ['word'];
    if (opts.quiet) say = say.filter((s) => s === 'meaning');
    return { word, prompt: skill.side, intro, say, intervals: intervals(skill, now), counts };
  };
  if (learning) return card(learning, false);
  if (newTurn || (newWord && !due)) {
    const sides = db.all(`SELECT s.* FROM skills s WHERE s.word_id = ? AND s.active = 1 ${quiet}`, newWord!.id);
    return card(sides[Math.floor(Math.random() * sides.length)], true);
  }
  if (due) return card(due, false);
  const early = one(LEARN_DUE, now + LEARN_AHEAD);
  if (early) return card(early, false);
  const soon = db.get(`SELECT MIN(s.due) AS due ${skills} AND s.due > 0`, ...args);
  const waiting = opts.quiet ? count(skills, `NOT (${loud}) AND ((${REVIEW_DUE}) OR (${LEARN_DUE}))`, end - 1, today, now) : 0;
  return { done: true, nextDue: soon?.due ?? null, newLeft: unseen, waiting };
}

/**
 * Credits a word used correctly in a conversation or a text to one of its sides.
 * A side met again the same day adds nothing, so talking for an hour cannot inflate it.
 */
export function creditUsed(db: Db, wordId: number, side: 'meaning' | 'written', mode: 'talk' | 'write', now = Date.now()): boolean {
  const s = db.get('SELECT last_review, reps FROM skills WHERE word_id = ? AND side = ? AND active = 1', wordId, side);
  if (!s || s.reps === 0 || s.last_review >= dayStart(now)) return false;
  review(db, wordId, side, 3, mode, now);
  return true;
}

export function stats(db: Db, langId: number, now = Date.now()) {
  const start = dayStart(now);
  const rows = db.all('SELECT r.ts, r.rating, r.mode FROM reviews r JOIN words w ON w.id = r.word_id WHERE w.lang_id = ? AND r.ts >= ?', langId, start - 400 * DAY);
  const days = new Map<number, number>();
  let right = 0;
  let month = 0;
  for (const r of rows) {
    const d = dayStart(r.ts);
    days.set(d, (days.get(d) ?? 0) + 1);
    if (r.mode === 'cards' && r.ts >= start - 30 * DAY) {
      month++;
      if (r.rating > 1) right++;
    }
  }
  const back = (t: number) => dayStart(t - DAY / 2);
  let streak = 0;
  for (let d = days.has(start) ? start : back(start); days.has(d); d = back(d)) streak++;
  const forecast = Array.from({ length: 7 }, (_, i) =>
    db.get(
      'SELECT COUNT(*) AS n FROM skills s JOIN words w ON w.id = s.word_id WHERE w.lang_id = ? AND w.suspended = 0 AND w.assumed = 0 AND s.active = 1 AND s.due >= ? AND s.due < ?',
      langId, i === 0 ? 1 : start + i * DAY, start + (i + 1) * DAY,
    )!.n as number);
  return { today: days.get(start) ?? 0, streak, recall: month ? right / month : null, forecast };
}
