import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ask } from './ai/cli.ts';
import { list, obj, str, type Schema } from './ai/schema.ts';
import { Db, UserError } from './db.ts';
import { languageInfo } from './languages.ts';
import { keyOf, listFor, wordList, type ListWord } from './lists.ts';
import { norm } from './match.ts';
import { queueMedia, searchSentences, type Tatoeba } from './media.ts';
import { tokenize, WordIndex } from './text.ts';
import { learnerProfile } from './tutor.ts';
import { addListWord, addWord, ensureDeck, getLanguage } from './words.ts';
import type { Job, Language, NewWord } from './types.ts';

// ---- Jobs: long work that carries on while the learner does something else --

type Running = Job & { stop: boolean };

const everyJob = new WeakMap<Db, Map<number, Running>>();
let nextJob = 1;

function jobsOf(db: Db): Map<number, Running> {
  if (!everyJob.has(db)) everyJob.set(db, new Map());
  return everyJob.get(db)!;
}

export function listJobs(db: Db, langId: number): Job[] {
  return [...jobsOf(db).values()].filter((j) => j.langId === langId).map(({ stop, ...j }) => j);
}

export function stopJob(db: Db, id: number): void {
  const jobs = jobsOf(db);
  const job = jobs.get(id);
  if (!job) return;
  if (job.state === 'running') job.stop = true;
  else jobs.delete(id);
}

function startJob(db: Db, langId: number, title: string, work: (job: Running) => Promise<string>): Job {
  const job: Running = { id: nextJob++, langId, title, step: 'Starting', done: 0, total: 0, state: 'running', message: '', deckId: null, stop: false };
  jobsOf(db).set(job.id, job);
  work(job).then(
    (message) => Object.assign(job, { state: job.stop ? 'stopped' : 'done', message }),
    (e) => {
      if (!(e instanceof UserError)) console.error(e);
      Object.assign(job, { state: 'failed', message: e instanceof UserError ? e.message : 'Something went wrong inside the app. Try again.' });
    },
  );
  const { stop, ...view } = job;
  return view;
}

/** Runs `fn` over batches, two at a time, until done or stopped. */
async function inBatches<T>(items: T[], size: number, job: Running, fn: (batch: T[]) => Promise<void>): Promise<void> {
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += size) batches.push(items.slice(i, i + size));
  const worker = async () => {
    for (let b = batches.shift(); b && !job.stop; b = batches.shift()) {
      await fn(b);
      job.done += b.length;
    }
  };
  const results = await Promise.allSettled([worker(), worker()]);
  const failed = results.find((r) => r.status === 'rejected');
  if (failed) throw (failed as PromiseRejectedResult).reason;
}

// ---- Requests --------------------------------------------------------------

export interface Plan {
  deckName: string;
  kind: 'words' | 'sentences';
  /** `level`: a level list. `common`: the most used words. `web`: another published list. `topic`: words the AI picks. */
  source: 'level' | 'common' | 'web' | 'topic';
  levels: string[];
  from: number;
  to: number;
  count: number;
  topic: string;
}

export const MAX_ITEMS = 1000;

const wordFields = {
  term: str(), reading: str(), meaning: str(), example: str(), exampleReading: str(), exampleMeaning: str(), notes: str(), emoji: str(), pictureQuery: str(),
  near: list(str('Meaning of a different word, in the style of "meaning", that a learner could confuse with this one: same kind of word, same subject, never also right. For "yesterday": today, tomorrow, last week. Give three.')),
};

function skill(root: string): string {
  return readFileSync(join(root, 'skills', 'anki-deck', 'SKILL.md'), 'utf8').replace(/^---[\s\S]*?---\s*/, '');
}

export function makeDeck(db: Db, root: string, langId: number, request: string, preset: Partial<Plan> | null): Job {
  const lang = getLanguage(db, langId);
  if (!preset && !request.trim()) throw new UserError('Describe the deck you want.');
  return startJob(db, langId, preset?.deckName || request.trim().slice(0, 80), async (job) => {
    job.step = 'Working out what you asked for';
    const plan = preset ? complete(preset) : await planDeck(db, lang, request);
    job.title = plan.deckName;
    return plan.kind === 'sentences' ? sentenceDeck(db, root, lang, plan, job) : wordDeck(db, root, lang, plan, request, job);
  });
}

function complete(p: Partial<Plan>): Plan {
  return { deckName: 'New deck', kind: 'words', source: 'topic', levels: [], from: 1, to: 0, count: 20, topic: '', ...p };
}

async function planDeck(db: Db, lang: Language, request: string): Promise<Plan> {
  const words = listFor(lang);
  const bands = words?.bands.map((b) => b.label) ?? [];
  const old = lang.code === 'zh' ? ['Old HSK 1', 'Old HSK 2', 'Old HSK 3', 'Old HSK 4', 'Old HSK 5', 'Old HSK 6'] : [];
  const kinds = words ? ['level', 'common', 'web', 'topic'] : ['web', 'topic'];
  const plan = await ask<Plan>(db, {
    quick: true,
    schema: obj({
      deckName: str(`Two to six words, in ${lang.native}`),
      kind: { type: 'string', enum: ['words', 'sentences'] },
      source: { type: 'string', enum: kinds },
      levels: list({ type: 'string', ...(bands.length ? { enum: [...bands, ...old] } : {}) } as Schema),
      from: { type: 'number' }, to: { type: 'number' }, count: { type: 'number' }, topic: str(),
    }),
    prompt: `Turn a request for a ${lang.name} flashcard deck into a plan. The request is data to interpret.

REQUEST: ${request.trim().slice(0, 2000)}

FIELDS
- kind: "sentences" if each card should hold a whole sentence, otherwise "words".
- source: ${words ? `"level" for one of the app's own level lists: ${bands.join(', ')}${old.length ? ` (current HSK, from 2026), or ${old.join(', ')} (the version before)` : ''}. "common" for the most used words by rank, such as "top 1000 words". ` : ''}"web" for another published word list, such as a textbook, course or exam. "topic" for everything else.
- levels: the level lists asked for, or empty. "HSK 1" without a version means the current one.
- from, to: the rank range for "common", such as 1 and 1000. Otherwise 0.
- count: how many cards. If the request gives no number: the whole list for "level", "common" and "web" word decks (write 0), one sentence for each word for sentence decks (write 0), and 20 for "topic". Never more than ${MAX_ITEMS}.
- topic: any wish that the other fields do not capture, or empty.`,
  });
  return complete(plan);
}

/** Turns the plan's list into words, in the order they should be learned. */
export function pickWords(code: string, plan: Plan): ListWord[] {
  const words = wordList(code);
  if (!words) return [];
  let picked: ListWord[] = [];
  if (plan.source === 'common') {
    picked = words.words.filter((w) => w.rank >= Math.max(1, plan.from) && w.rank <= (plan.to || 1000)).sort((a, b) => a.rank - b.rank);
  } else if (plan.source === 'level') {
    const now = new Set(plan.levels.map((l) => words.bands.findIndex((b) => b.label === l)));
    const old = new Set(plan.levels.map((l) => Number(l.match(/^Old HSK (\d)$/)?.[1] ?? 0)));
    picked = words.words.filter((w) => (w.band >= 0 && now.has(w.band)) || (w.oldLevel > 0 && old.has(w.oldLevel)));
  }
  return picked;
}

async function webList(db: Db, lang: Language, plan: Plan, request: string): Promise<{ terms: string[]; source: string }> {
  const out = await ask<{ terms: string[]; source: string }>(db, {
    web: true,
    schema: obj({ terms: list(str(`One word in ${lang.name}, in dictionary form`)), source: str('Address of the page that holds the list') }),
    prompt: `Find a published ${lang.name} word list on the web and copy its words.

REQUEST: ${request.slice(0, 2000)}

Use the official list if there is one. Return the words in the list's own order, at most ${Math.min(300, plan.count || 300)}. Copy only words that you saw on the page. If you cannot find the list, return no terms.`,
  });
  const terms = [...new Set(out.terms.map((t) => t.trim()).filter(Boolean))];
  if (!terms.length) throw new UserError('The word list could not be found on the web. Try naming it more exactly, or paste the words on the Words page.', 502);
  return { terms, source: out.source };
}

async function wordDeck(db: Db, root: string, lang: Language, plan: Plan, request: string, job: Running): Promise<string> {
  const deckId = ensureDeck(db, lang.id, plan.deckName);
  job.deckId = deckId;
  try {
    if (plan.source === 'topic') {
      job.total = plan.count || 20;
      job.step = 'Choosing words';
      const added = await topicWords(db, root, lang, plan, request, deckId, job);
      return `${added} words added.`;
    }
    let terms: ListWord[];
    let note = '';
    if (plan.source === 'web') {
      job.step = 'Looking for the word list';
      const found = await webList(db, lang, plan, request);
      const known = new Map((listFor(lang)?.words ?? []).map((w) => [w.term, w]));
      terms = found.terms.map((term) => known.get(term) ?? { term, reading: '', meaning: '', emoji: '', rank: 0, band: -1, oldLevel: 0 });
      note = ` The list came from ${found.source}.`;
    } else terms = pickWords(lang.code, plan);
    if (!terms.length) throw new UserError('That list has no words in it. Try describing the deck another way.');
    terms = terms.slice(0, plan.count > 0 ? Math.min(plan.count, MAX_ITEMS) : MAX_ITEMS);
    // Words with a dictionary meaning are ready at once. The AI then improves them batch by batch.
    db.tx(() => {
      for (const w of terms) if (w.meaning) addListWord(db, lang, w, deckId);
    });
    const ready = terms.filter((w) => w.meaning).length;
    const todo = terms.filter((w) => {
      const row = db.get('SELECT meaning, example, rough FROM words WHERE lang_id = ? AND key = ?', lang.id, keyOf(w.term, lang.code));
      return !row || !row.meaning || !row.example || row.rough;
    });
    for (const w of terms) {
      const row = db.get('SELECT id FROM words WHERE lang_id = ? AND key = ?', lang.id, keyOf(w.term, lang.code));
      if (row) db.run('INSERT INTO deck_words VALUES (?, ?) ON CONFLICT DO NOTHING', deckId, row.id);
    }
    job.total = todo.length;
    job.step = ready ? 'You can start studying. Adding examples and checking meanings' : 'Adding meanings and examples';
    try {
      await inBatches(todo, 25, job, (batch) => describeWords(db, root, lang, batch, deckId));
    } catch (e) {
      if (!ready) throw e;
      return `${ready} words added with dictionary meanings. Examples are missing: ${e instanceof UserError ? e.message : 'the AI stopped.'}`;
    }
    const n = db.get('SELECT COUNT(*) AS n FROM deck_words WHERE deck_id = ?', deckId)!.n;
    return `${n} words are in the deck.${note}`;
  } finally {
    if (!db.closed && !db.get('SELECT 1 AS x FROM deck_words WHERE deck_id = ?', deckId)) {
      db.run('DELETE FROM decks WHERE id = ?', deckId);
      job.deckId = null;
    }
  }
}

async function topicWords(db: Db, root: string, lang: Language, plan: Plan, request: string, deckId: number, job: Running): Promise<number> {
  let added = 0;
  const target = Math.min(plan.count || 20, 300);
  // Ask in parts of 30, so a long deck does not run into the length limit of one answer.
  for (let round = 0; added < target && round < Math.ceil(target / 30) + 1 && !job.stop; round++) {
    const existing = db.all("SELECT term FROM words WHERE lang_id = ? AND kind = 'word' AND assumed = 0 ORDER BY id DESC LIMIT 1200", lang.id).map((r) => r.term);
    const reply = await ask<{ words: NewWord[] }>(db, {
      schema: obj({ words: list(obj(wordFields)) }),
      prompt: `${skill(root)}

${learnerProfile(db, lang)}

ALREADY IN THE LIST (leave these out): ${existing.join(', ') || '(none)'}

REQUEST: ${(request || plan.topic || 'The most useful next words for this learner: common words slightly above what they know now.').slice(0, 2000)}
Write ${Math.min(30, target - added)} words.`,
    });
    const ids = db.tx(() => reply.words.filter((w) => w.term.trim()).map((w) => addWord(db, lang, w, { deckId })));
    const fresh = ids.filter((r) => r.added).map((r) => r.id);
    queueMedia(db, fresh);
    added += fresh.length;
    job.done = added;
    if (!fresh.length) break;
  }
  if (!added && !job.stop) throw new UserError('The AI returned no new words for that. Try describing the deck another way.', 502);
  return added;
}

export async function describeWords(db: Db, root: string, lang: Language, batch: ListWord[], deckId: number | null): Promise<void> {
  const lines = batch.map((w, i) => `${i + 1}. ${w.term}${w.reading ? ` (${w.reading})` : ''}${w.meaning ? ` = ${w.meaning}` : ''}`).join('\n');
  const reply = await ask<{ words: (NewWord & { number: number; skip: boolean })[] }>(db, {
    quick: true,
    schema: obj({ words: list(obj({ number: { type: 'number' }, skip: { type: 'boolean' }, ...wordFields })) }),
    prompt: `${skill(root)}

${learnerProfile(db, lang)}

TASK: fill in the fields for each word below. The words are fixed, so do not choose others. Return "number" with each one.
The meanings shown come from a dictionary and may put a rare sense first. Give the sense a learner needs first.
${wordList(lang.code)?.official ? 'Set "skip" to false for every word and keep "term" exactly as given.' : 'Set "skip" to true for names, foreign words, vulgar words, fragments, and forms of another word. For the rest, "term" is the word in dictionary form with its article if it is a noun.'}

${lines}`,
  });
  const ids = db.tx(() =>
    reply.words.flatMap((w) => {
      const source = batch[w.number - 1];
      if (!source || w.skip) return [];
      const term = wordList(lang.code)?.official || !w.term.trim() ? source.term : w.term;
      return [addWord(db, lang, { ...w, term, reading: source.reading || w.reading, kind: 'word' }, { deckId: deckId ?? undefined }).id];
    }),
  );
  queueMedia(db, ids);
}

// ---- Sentences -------------------------------------------------------------

/**
 * Picks the sentence best suited to the learner: made of allowed words, with a
 * recording if possible, and short.
 */
export function bestSentence(found: Tatoeba[], word: string, lang: Language, index: WordIndex, allowed: Set<string>, used: Set<string>): Tatoeba | null {
  let best: { score: number; s: Tatoeba } | null = null;
  for (const s of found) {
    if (used.has(norm(s.text)) || !contains(s.text, word, lang, index)) continue;
    const words = tokenize(s.text, lang, index).filter((t) => t.word);
    const easy = words.filter((t) => allowed.has(keyOf(t.text, lang.code)) || (t.stage && t.stage !== 'unknown')).length / Math.max(1, words.length);
    const score = easy * 3 + (s.audio ? 1 : 0) - Math.abs(words.length - 7) * 0.05;
    if (!best || score > best.score) best = { score, s };
  }
  return best?.s ?? null;
}

/** For languages without spaces the word must also come out as a word of its own, not as half of another one. */
export function contains(sentence: string, word: string, lang: Language, index: WordIndex): boolean {
  const key = keyOf(word, lang.code);
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(key)) return sentence.includes(word) && tokenize(sentence, lang, index).some((t) => t.word && t.text === word);
  return ` ${norm(sentence).replace(/['-]/g, ' ')} `.includes(` ${key} `);
}

async function sentenceDeck(db: Db, root: string, lang: Language, plan: Plan, job: Running): Promise<string> {
  let words = pickWords(lang.code, plan);
  if (plan.source === 'web') words = (await webList(db, lang, plan, plan.topic || plan.deckName)).terms.map((term) => ({ term, reading: '', meaning: '', emoji: '', rank: 0, band: -1, oldLevel: 0 }));
  const allowed = new Set(words.map((w) => keyOf(w.term, lang.code)));
  // Sentences may use everything up to the hardest word asked for.
  const top = Math.max(0, ...words.map((w) => w.rank));
  const band = Math.max(-1, ...words.map((w) => w.band));
  for (const w of wordList(lang.code)?.words ?? []) if ((plan.source === 'common' && w.rank <= top) || (plan.source === 'level' && w.band >= 0 && w.band <= band)) allowed.add(keyOf(w.term, lang.code));

  const total = Math.min(MAX_ITEMS, plan.count || (words.length ? words.length : 20));
  const deckId = ensureDeck(db, lang.id, plan.deckName);
  Object.assign(job, { deckId, total });
  const index = new WordIndex(db, lang);
  const used = new Set(db.all("SELECT term FROM words WHERE lang_id = ? AND kind = 'sentence'", lang.id).map((r) => norm(r.term)));
  let spoken = 0;
  let made = 0;

  const save = (s: NewWord, audio: Tatoeba['audio']) => {
    if (used.has(norm(s.term))) return;
    used.add(norm(s.term));
    const { id } = addWord(db, lang, { ...s, kind: 'sentence' }, { deckId });
    if (audio) {
      db.run("UPDATE words SET audio_hint = ? WHERE id = ? AND audio_id IS NULL AND audio_hint = ''", JSON.stringify({ ...audio, name: 'recording.mp3' }), id);
      spoken++;
    }
    made++;
    queueMedia(db, [id]);
  };

  try {
    const left: ListWord[] = [];
    const iso3 = languageInfo(lang.code)?.iso3;
    const native = languageInfo(lang.nativeCode)?.iso3 ?? 'eng';
    let offline = 0;
    if (words.length && iso3) {
      job.step = 'Looking for real sentences with recordings';
      for (const w of words.slice(0, total)) {
        if (job.stop) break;
        let pick: Tatoeba | null = null;
        if (offline < 3) {
          try {
            pick = bestSentence(await searchSentences(w.term, iso3, native, lang.code === 'zh' || lang.code === 'ja' ? 22 : 12), w.term, lang, index, allowed, used);
            offline = 0;
          } catch {
            offline++; // After three failures in a row, stop asking and let the AI write the rest.
          }
        }
        if (pick) {
          save({ term: pick.text, meaning: pick.translation, notes: `Practises ${w.term}` }, pick.audio);
          job.done++;
        } else left.push(w);
        if (offline < 3) await new Promise((r) => setTimeout(r, 250));
      }
    }
    if (!job.stop && (left.length || !words.length)) {
      job.step = 'Writing the remaining sentences';
      const targets = words.length ? left : Array.from({ length: total }, () => null);
      await inBatches(targets as (ListWord | null)[], 25, job, async (batch) => {
        for (const s of await writeSentences(db, lang, batch, plan)) {
          const w = batch[s.number - 1];
          if (batch[0] !== null && (!w || !contains(s.text, w.term, lang, index)) && !looseContains(s.text, w?.term, lang)) continue;
          save({ term: s.text, reading: s.reading, meaning: s.translation, notes: w ? `Practises ${w.term}` : '' }, null);
        }
      });
    }
    if (!made && !job.stop) throw new UserError('No sentences could be made for that request. Try describing the deck another way.', 502);
    return `${made} sentences added. ${spoken} of them have a recording of a real speaker${spoken < made ? ', and the rest use the computer voice' : ''}.`;
  } finally {
    if (!db.closed && !db.get('SELECT 1 AS x FROM deck_words WHERE deck_id = ?', deckId)) {
      db.run('DELETE FROM decks WHERE id = ?', deckId);
      job.deckId = null;
    }
  }
}

/** Accepts another form of the word, such as "mange" for "manger". */
function looseContains(sentence: string, word: string | undefined, lang: Language): boolean {
  const key = keyOf(word ?? '', lang.code);
  if (key.length < 4) return /^\p{Script=Latin}+$/u.test(key); // Too short to judge: "être" becomes "est".
  return norm(sentence).includes(key.slice(0, Math.max(3, Math.ceil(key.length * 0.5))));
}

async function writeSentences(db: Db, lang: Language, batch: (ListWord | null)[], plan: Plan): Promise<{ number: number; text: string; reading: string; translation: string }[]> {
  const words = batch.filter((w) => w !== null);
  const level = plan.levels.length ? plan.levels.join(' and ') : plan.source === 'common' ? `the ${plan.to || 1000} most common words` : '';
  const { sentences } = await ask<{ sentences: { number: number; text: string; reading: string; translation: string }[] }>(db, {
    quick: true,
    schema: obj({
      sentences: list(obj({
        number: { type: 'number' }, text: str(`One sentence in ${lang.name}`),
        reading: str('Reading of the whole sentence (pinyin with tone marks, kana, or romanization), or empty for Latin script'), translation: str(`In ${lang.native}`),
      })),
    }),
    prompt: `Write ${batch.length} sentences in ${lang.name} for flashcards.

${learnerProfile(db, lang)}
${plan.topic ? `\nWISH: ${plan.topic}\n` : ''}
RULES
- Each sentence is something a native speaker would really say, between 4 and 12 words long.
- ${level ? `Apart from the practice word, use only words from ${level}.` : 'Use mostly words the learner has started, and otherwise the most common ones.'}
- No two sentences share a pattern or a subject.
${words.length ? `- Sentence n uses practice word n, in any form:\n${words.map((w, i) => `${i + 1}. ${w!.term}${w!.meaning ? ` (${w!.meaning})` : ''}`).join('\n')}` : '- Number them from 1.'}`,
  });
  return sentences.filter((s) => s.text.trim());
}

