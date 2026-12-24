import { Db, UserError } from './db.ts';
import { ask } from './ai/cli.ts';
import { list, obj, str } from './ai/schema.ts';
import { coverage, WordIndex } from './text.ts';
import { learnerProfile, sampleWords } from './tutor.ts';
import { addWord, getLanguage, safeReading } from './words.ts';

export interface ListenItem {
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
}

/** Builds a listening session from sentences the learner's own cards hold, so it needs no AI. */
export function listenSet(db: Db, langId: number, count = 8): ListenItem[] {
  const lang = getLanguage(db, langId);
  const index = new WordIndex(db, lang);
  const pool = db
    .all(
      `SELECT w.id, w.kind, w.term, w.reading, w.meaning, w.example, w.example_reading, w.example_meaning, w.audio_id FROM words w
       WHERE w.lang_id = ? AND ((w.kind = 'sentence' AND w.meaning <> '') OR (w.example <> '' AND w.example_meaning <> '')) ORDER BY RANDOM() LIMIT 400`,
      langId,
    )
    .map((r) => r.kind === 'sentence'
      ? { wordId: r.id as number, text: r.term, reading: r.reading, translation: r.meaning, audio: r.audio_id ? `/api/media/${r.audio_id}` : null }
      : { wordId: null, text: r.example, reading: r.example_reading, translation: r.example_meaning, audio: null })
    .map((s) => ({ ...s, fit: coverage(s.text, lang, index) + (s.audio ? 0.15 : 0) }));
  if (pool.length < 4) return [];
  // The easier the learner finds things, the further from fully known the sentences may be.
  const aim = 0.95 - lang.offset * 0.1;
  const chosen = [...pool].sort((a, b) => Math.abs(a.fit - aim) - Math.abs(b.fit - aim)).slice(0, count).sort(() => Math.random() - 0.5);
  return chosen.map(({ fit, ...s }, i) => {
    const others = pool.filter((p) => p.translation !== s.translation).sort((a, b) => Math.abs(a.translation.length - s.translation.length) - Math.abs(b.translation.length - s.translation.length)).slice(0, 8).sort(() => Math.random() - 0.5).slice(0, 3);
    const choices = [s.translation, ...others.map((o) => o.translation)].sort(() => Math.random() - 0.5);
    return { ...s, choices, answer: choices.indexOf(s.translation), dictation: i % 3 === 2 };
  });
}

/** Asks the AI for fresh sentences at the learner's level when their own cards have too few. */
export async function writeListening(db: Db, langId: number): Promise<number> {
  const lang = getLanguage(db, langId);
  const targets = [...sampleWords(db, langId, 'learning', 10, 'w.last_review'), ...sampleWords(db, langId, 'confident', 6)].map((r) => r.term);
  const { sentences } = await ask<{ sentences: { text: string; reading: string; translation: string }[] }>(db, {
    quick: true,
    schema: obj({ sentences: list(obj({ text: str(`In ${lang.name}`), reading: str('Reading (pinyin with tone marks, kana, or romanization), or empty for Latin script'), translation: str(`In ${lang.native}`) })) }),
    prompt: `Write 12 short sentences in ${lang.name} for a listening exercise. They will be read aloud.

${learnerProfile(db, lang)}

- Each is something people really say, 3 to 10 words long, and different from the others.
- Use words the learner has started, with at most one new word in a sentence. Work in these where they fit: ${targets.join(', ') || '(none)'}
- Write numbers in words. Use no names, abbreviations or foreign words.`,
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
