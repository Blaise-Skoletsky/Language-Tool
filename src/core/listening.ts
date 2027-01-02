import { Db, UserError } from './db.ts';
import { ask } from './ai/cli.ts';
import { list, obj, str } from './ai/schema.ts';
import { sentenceOptions } from './options.ts';
import { coverage, WordIndex } from './text.ts';
import { learnerProfile, sampleWords } from './tutor.ts';
import { addWord, getLanguage, safeReading } from './words.ts';

export interface ListenItem {
  id: number;
  /** The word whose card this sentence comes from, for its recording. */
  wordId: number | null;
  text: string;
  reading: string;
  translation: string;
  audio: string | null;
  choices: string[];
  answer: number;
  /** Ask for the whole sentence back in place of its meaning. */
  dictation: boolean;
  /** Say it right after the speaker, with the text in view. */
  shadow: boolean;
}

/** How many sentences are waiting that the learner has not heard in this mode yet. */
export function unheard(db: Db, langId: number): number {
  return db.get(`SELECT COUNT(*) AS n FROM words WHERE lang_id = ? AND heard = 0 AND prepared = 0 AND ${USABLE}`, langId)!.n;
}

const USABLE = "((kind = 'sentence' AND meaning <> '') OR (example <> '' AND example_meaning <> ''))";

export function markHeard(db: Db, ids: number[], now = Date.now()): void {
  db.tx(() => ids.forEach((id) => db.run('UPDATE words SET heard = ? WHERE id = ?', now, id)));
}

/** The sentences of the next listening session, new ones first. `pool` holds all there are. */
function choose(db: Db, langId: number, count: number) {
  const lang = getLanguage(db, langId);
  const index = new WordIndex(db, lang);
  const pool = db
    .all(
      `SELECT w.id, w.kind, w.term, w.reading, w.meaning, w.example, w.example_reading, w.example_meaning, w.audio_id, w.heard FROM words w
       WHERE w.lang_id = ? AND w.prepared = 0 AND ${USABLE} ORDER BY w.heard, w.id DESC LIMIT 400`,
      langId,
    )
    .map((r) => r.kind === 'sentence'
      ? { id: r.id as number, heard: r.heard as number, wordId: r.id as number | null, text: r.term, reading: r.reading, translation: r.meaning, audio: r.audio_id ? `/api/media/${r.audio_id}` : null }
      : { id: r.id as number, heard: r.heard as number, wordId: null, text: r.example, reading: r.example_reading, translation: r.example_meaning, audio: null })
    .map((s) => ({ ...s, fit: coverage(s.text, lang, index) + (s.audio ? 0.15 : 0) }))
    .filter((s, i, all) => all.findIndex((o) => o.text === s.text) === i);
  if (pool.length < 4) return { pool, chosen: [] };
  // The easier the learner finds things, the further from fully known the sentences may be.
  const aim = 0.95 - lang.offset * 0.1;
  // Always the same ones until they are heard, so that their voices can be made ahead of time.
  const off = (s: (typeof pool)[number]) => Math.abs(s.fit - aim) + (s.heard ? 1 : 0);
  return { pool, chosen: [...pool].sort((a, b) => off(a) - off(b) || a.heard - b.heard || a.id - b.id).slice(0, count) };
}

/** What the next listening session will play. A sentence without a recording still needs a voice. */
export const nextToHear = (db: Db, langId: number, count = 8): { text: string; audio: string | null }[] => choose(db, langId, count).chosen;

/** Builds a listening session from sentences on this computer, so it needs no AI. */
export function listenSet(db: Db, langId: number, count = 8): ListenItem[] {
  const { pool, chosen } = choose(db, langId, count);
  return chosen.map(({ fit, heard, ...s }, i) => {
    // The more of its words are known, the closer the answers.
    const choices = sentenceOptions(s.translation, pool.map((p) => p.translation), fit >= 0.95 ? 2 : fit >= 0.6 ? 1 : 0);
    return { ...s, choices, answer: choices.indexOf(s.translation), dictation: i % 3 === 2, shadow: i % 4 === 3 };
  });
}

/** Asks the AI for fresh sentences at the learner's level when their own cards have too few. */
export async function writeListening(db: Db, langId: number, about = '', soon: string[] = []): Promise<number> {
  const lang = getLanguage(db, langId);
  const targets = soon.length ? soon : [...sampleWords(db, langId, 'learning', 10, 'w.last_review'), ...sampleWords(db, langId, 'confident', 6)].map((r) => r.term);
  const had = db.all("SELECT term FROM words WHERE lang_id = ? AND kind = 'sentence' ORDER BY id DESC LIMIT 40", langId).map((r) => r.term);
  const { sentences } = await ask<{ sentences: { text: string; reading: string; translation: string }[] }>(db, {
    quick: true,
    schema: obj({ sentences: list(obj({ text: str(`In ${lang.name}`), reading: str('Reading (pinyin with tone marks, kana, or romanization), or empty for Latin script'), translation: str(`In ${lang.native}`) })) }),
    prompt: `Write 16 short sentences in ${lang.name} for a listening exercise. They will be read aloud.

${learnerProfile(db, lang, soon)}

- ALREADY USED, so write different ones: ${had.join(' / ') || '(none)'}
- Each is something people really say, 3 to 10 words long, and different from the others.
- Use words the learner has started, with at most one new word in a sentence. Work in these where they fit: ${targets.join(', ') || '(none)'}
${about ? `- Let at least half be about ${about}.\n` : ''}- Write numbers in words. Use no names, abbreviations or foreign words.`,
  });
  const good = sentences.filter((s) => s.text.trim() && s.translation.trim());
  if (!good.length) throw new UserError('The AI did not return any sentences. Try again.', 502);
  db.tx(() => {
    for (const s of good) {
      // Kept out of the flashcards until the learner saves one.
      const { id, added } = addWord(db, lang, { term: s.text, reading: safeReading(lang.code, s.text, s.reading), meaning: s.translation, kind: 'sentence' });
      if (added) db.run('UPDATE words SET suspended = 1 WHERE id = ?', id);
    }
  });
  return good.length;
}
