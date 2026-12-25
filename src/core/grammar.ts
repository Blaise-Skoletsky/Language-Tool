import { ask } from './ai/cli.ts';
import { list, obj, str } from './ai/schema.ts';
import { Db, UserError } from './db.ts';
import { pay } from './game.ts';
import { norm } from './match.ts';
import { SYLLABUS } from './syllabus.ts';
import { learnerProfile } from './tutor.ts';
import { getLanguage, safeReading } from './words.ts';

export interface GrammarExercise {
  /** `gap`: pick what fills ___. `order`: put the pieces in order. */
  kind: 'gap' | 'order';
  prompt: string;
  translation: string;
  choices: string[];
  answer: string;
  why: string;
}

export interface GrammarLesson {
  unit: number;
  title: string;
  /** How the learner's own language does it, and what is different here. */
  compare: string;
  points: string[];
  examples: { text: string; reading: string; translation: string; own: string }[];
  exercises: GrammarExercise[];
  done: boolean;
}

/** The topic for a unit, or empty when the AI should choose. `index` counts the units within the band. */
export function topicFor(code: string, band: number, index: number): string {
  return SYLLABUS[code]?.[band]?.[index] ?? '';
}

const running = new Map<string, Promise<GrammarLesson>>();

/** Opens the grammar lesson of a unit. It is written once and kept. */
export function openGrammar(db: Db, langId: number, unit: number, place: { band: number; index: number; label: string; about: string }, soon: string[] = []): Promise<GrammarLesson> {
  const kept = read(db, langId, unit);
  if (kept) return Promise.resolve(kept);
  const key = `${db.dir}|${langId}|${unit}`;
  if (!running.has(key)) running.set(key, write(db, langId, unit, place, soon).finally(() => running.delete(key)));
  return running.get(key)!;
}

function read(db: Db, langId: number, unit: number): GrammarLesson | null {
  const row = db.get('SELECT * FROM grammar WHERE lang_id = ? AND unit = ?', langId, unit);
  return row ? { ...JSON.parse(row.body), unit, title: row.title, done: !!row.done } : null;
}

async function write(db: Db, langId: number, unit: number, place: { band: number; index: number; label: string; about: string }, soon: string[]): Promise<GrammarLesson> {
  const lang = getLanguage(db, langId);
  const [topic, stress] = topicFor(lang.code, place.band, place.index).split(' | ');
  const had = db.all('SELECT title FROM grammar WHERE lang_id = ? ORDER BY unit', langId).map((r) => r.title);
  const out = await ask<Omit<GrammarLesson, 'unit' | 'done'>>(db, {
    schema: obj({
      title: str(`Short title in ${lang.native}, naming the ${lang.name} words it is about`),
      compare: str(`Two to four sentences in ${lang.native}: how ${lang.native} says this, and what ${lang.name} does differently`),
      points: list(str(`One rule in ${lang.native}, one or two sentences`)),
      examples: list(obj({ text: str(`In ${lang.name}`), reading: str('Reading (pinyin with tone marks, kana, or romanization), or empty for Latin script'), translation: str(`Natural ${lang.native}`), own: str(`Word for word in ${lang.native}, in the order of the ${lang.name} sentence`) })),
      exercises: list(obj({
        kind: { type: 'string', enum: ['gap', 'order'] }, prompt: str('gap: the sentence with ___ for the missing part. order: empty'), translation: str(`The whole sentence in ${lang.native}`),
        choices: list(str()), answer: str('gap: the right choice. order: the whole sentence'), why: str(`One sentence in ${lang.native} that explains the answer`),
      })),
    }),
    prompt: `Write one short grammar lesson about ${lang.name} for a speaker of ${lang.native}.

${learnerProfile(db, lang, soon)}

TOPIC: ${topic ? `${topic}. ${stress ?? ''}` : `Choose the most useful point that a learner at ${place.label || 'this level'} still needs.`}
ALREADY TAUGHT: ${had.join(' / ') || '(none)'}

RULES
- Explain by comparing with ${lang.native}, the language the learner already knows. Say plainly where a word-for-word translation goes wrong.
- Three to five points, in plain words. Explain any grammar term you use.
- Four to six examples, from very easy to a little harder. Use words the learner has started or the most common ones, so that only the grammar is new.${place.about ? ` Let the sentences be about ${place.about} where that is natural.` : ''}
- Six exercises: four "gap" with three or four choices of which exactly one is right and the others are what a learner would really mix up, and two "order" where choices are the 3 to 7 pieces of the sentence in mixed order, which joined in the right order give the answer. An "order" sentence must have only one natural order.
- Every sentence must be correct, natural ${lang.name}.${lang.code === 'zh' ? ' Use simplified characters.' : ''}`,
  });
  const exercises = out.exercises.filter(usable);
  if (!out.points.length || !out.examples.length || exercises.length < 2) throw new UserError('The AI did not finish the lesson. Try again.', 502);
  const examples = out.examples.map((e) => ({ ...e, reading: safeReading(lang.code, e.text, e.reading) }));
  const title = out.title.trim() || topic || 'Grammar';
  db.run('INSERT INTO grammar (lang_id, unit, title, body) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING', langId, unit, title, JSON.stringify({ compare: out.compare, points: out.points, examples, exercises }));
  return read(db, langId, unit)!;
}

const bare = (s: string) => norm(s).replace(/ /g, '');

/** Leaves out exercises that cannot be answered as written. */
export function usable(e: GrammarExercise): boolean {
  if (e.kind === 'gap') return e.prompt.includes('___') && e.choices.filter((c) => c === e.answer).length === 1 && new Set(e.choices).size === e.choices.length && e.choices.length > 1;
  const letters = (s: string) => [...bare(s)].sort().join('');
  return e.choices.length > 2 && letters(e.choices.join('')) === letters(e.answer);
}

export const sameOrder = (pieces: string[], answer: string): boolean => bare(pieces.join(' ')) === bare(answer);

export function finishGrammar(db: Db, langId: number, unit: number): { coins: number } {
  const first = db.run('UPDATE grammar SET done = 1 WHERE lang_id = ? AND unit = ? AND done = 0', langId, unit).changes > 0;
  return { coins: first ? pay(db, langId, 'grammar') : 0 };
}

export function listGrammar(db: Db, langId: number): { unit: number; title: string; done: boolean }[] {
  return db.all('SELECT unit, title, done FROM grammar WHERE lang_id = ? ORDER BY unit', langId).map((r) => ({ unit: r.unit, title: r.title, done: !!r.done }));
}
