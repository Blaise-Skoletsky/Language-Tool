import { ask } from './ai/cli.ts';
import { list, obj, str } from './ai/schema.ts';
import { Db, UserError } from './db.ts';
import { wordList, type ListWord } from './lists.ts';
import { getLanguage } from './words.ts';
import type { QuizItem } from './types.ts';

export const PER_BAND = 8;
const PASS = 0.7;

// Meanings for the French test, so it works without the AI. Each word is common at its level.
const FRENCH: string[][] = [
  ['maison = house', 'manger = to eat', 'eau = water', 'petit = small', 'ami = friend', 'livre = book', 'demain = tomorrow', 'acheter = to buy', 'rouge = red', 'enfant = child', 'ville = city', 'porte = door'],
  ['oublier = to forget', 'chaussure = shoe', 'gagner = to win; to earn', 'cuisine = kitchen', 'souvent = often', 'plage = beach', 'cadeau = gift', 'lent = slow', 'voyager = to travel', 'pluie = rain', 'épaule = shoulder', 'assiette = plate'],
  ['pourtant = however', 'éviter = to avoid', 'colère = anger', 'emprunter = to borrow', 'bruit = noise', 'mensonge = lie', 'réussir = to succeed', 'étrange = strange', 'couloir = hallway', 'remplacer = to replace', 'prêter = to lend', 'fier = proud'],
  ['atteindre = to reach', 'davantage = more', 'enjeu = what is at stake', 'méfiance = distrust', 'bouleverser = to upset deeply', 'néanmoins = nevertheless', 'épanoui = fulfilled', 'soutenir = to support', 'piège = trap', 'craindre = to fear', 'souligner = to emphasize', 'gaspiller = to waste'],
  ['entraver = to hinder', 'désormais = from now on', 'dérisoire = laughably small', 'éphémère = short-lived', 'étayer = to back up with evidence', 'acharné = relentless', 'prôner = to advocate', 'ébranler = to shake', 'louche = shady; suspicious', 'enliser = to get bogged down', 'mièvre = sickly sweet; sappy', 'sournois = sly'],
];

type Entry = Pick<ListWord, 'term' | 'reading' | 'meaning' | 'band'>;

function shuffle<T>(items: T[]): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Builds a multiple-choice test that climbs through the levels. */
export async function placementTest(db: Db, langId: number): Promise<QuizItem[]> {
  const lang = getLanguage(db, langId);
  const words = wordList(lang.code);
  if (!words) throw new UserError(`There is no test for ${lang.name}. Add words you know on the Words page.`);
  let pool: Entry[];
  if (lang.code === 'zh' && lang.nativeCode === 'en') {
    // Grammar words such as 了 have meanings in brackets, which make poor test questions.
    pool = words.words.filter((w) => w.band >= 0 && w.meaning && !w.meaning.startsWith('(') && w.meaning.length < 45);
  } else if (lang.code === 'fr' && lang.nativeCode === 'en') {
    pool = FRENCH.flatMap((band, i) => band.map((line) => {
      const [term, meaning] = line.split(' = ');
      return { term, meaning, reading: '', band: i };
    }));
  } else {
    const sample = words.bands.flatMap((_, b) => shuffle(words.words.filter((w) => w.band === b)).slice(0, 14));
    const { entries } = await ask<{ entries: { number: number; reading: string; meaning: string; skip: boolean }[] }>(db, {
      schema: obj({ entries: list(obj({ number: { type: 'number' }, reading: str(), meaning: str(), skip: { type: 'boolean' } })) }),
      prompt: `These ${lang.name} words are for a vocabulary test. For each number give the main meaning in ${lang.native} in one to four words, and the reading if the script is not Latin (otherwise empty). Set "skip" to true for names, foreign words, vulgar words, and words whose ${lang.native} translation looks almost the same.\n${sample.map((w, i) => `${i + 1}. ${w.term}`).join('\n')}`,
    });
    pool = entries.filter((e) => !e.skip && e.meaning.trim() && sample[e.number - 1]).map((e) => ({ ...sample[e.number - 1], reading: e.reading, meaning: e.meaning }));
  }
  return words.bands.flatMap((_, band) => {
    const own = shuffle(pool.filter((w) => w.band === band));
    return own.slice(0, PER_BAND).map((w) => {
      const others = shuffle(own.filter((o) => o.term !== w.term && !overlap(o.meaning, w.meaning))).slice(0, 3);
      const choices = shuffle([w.meaning, ...others.map((o) => o.meaning)]);
      return { term: w.term, reading: w.reading, choices, answer: choices.indexOf(w.meaning), band };
    });
  });
}

function overlap(a: string, b: string): boolean {
  const senses = (s: string) => s.toLowerCase().replace(/\(.*?\)/g, '').split(/[;,]/).map((x) => x.trim()).filter(Boolean);
  const other = new Set(senses(b));
  return senses(a).some((s) => other.has(s));
}

/** The highest level passed, counting up from the first one failed. -1 is level 0. */
export function placementResult(answers: { band: number; correct: boolean }[]): number {
  let level = -1;
  for (;;) {
    const band = answers.filter((a) => a.band === level + 1);
    if (!band.length || band.filter((a) => a.correct).length / band.length < PASS) return level;
    level++;
  }
}
