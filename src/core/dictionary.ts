import { readFileSync } from 'node:fs';
import { convert } from '../shared/pinyin.ts';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { toSimplified, toTraditional } from '../shared/hanzi.ts';
import { ask } from './ai/cli.ts';
import { list, obj, str } from './ai/schema.ts';
import { Db, UserError } from './db.ts';
import { bestSentence, contains } from './decks.ts';
import { languageInfo } from './languages.ts';
import { keyOf, listFor, wordList } from './lists.ts';
import { norm } from './match.ts';
import { queueMedia, searchSentences } from './media.ts';
import { WordIndex } from './text.ts';
import { learnerProfile } from './tutor.ts';
import { addWord, findWord, getLanguage, getWord, safeReading } from './words.ts';
import type { DictEntry, Example, Language, Word } from './types.ts';

// Looks up any word, saved or not. Chinese has the whole CC-CEDICT dictionary
// inside the app. Other languages are looked up on Wiktionary, and the AI
// answers what neither has.

type Row = [term: string, traditional: string, reading: string, meaning: string];
let zh: { rows: Row[]; plain: string[]; ease: Map<string, number> } | null = null;

const plain = (s: string) => s.normalize('NFD').replace(/ü|u\u0308|v/g, 'u').replace(/\p{M}/gu, '').toLowerCase();
const tight = (s: string) => plain(s).replace(/[^\p{L}]/gu, '');

function chinese(root: string) {
  if (!zh) {
    const rows: Row[] = JSON.parse(gunzipSync(readFileSync(join(root, 'data', 'dict', 'zh.json.gz'))).toString('utf8'));
    zh = { rows, plain: rows.map((r) => tight(r[2])), ease: new Map((wordList('zh')?.words ?? []).map((w) => [w.term, Math.max(0, w.band) / 10 + Math.min(w.rank, 20_000) / 400_000])) };
  }
  return zh;
}

const HAN = /\p{Script=Han}/u;

const toned = (s: string) => convert(s.replace(/u:/g, 'ü'), { format: 'numToSymbol' });

/** CC-CEDICT writes "CL:壺|壶[hu2]". Learners get "measure word 壶 hú". */
export const tidy = (meaning: string): string =>
  meaning
    .replace(/CL:/g, 'measure word ')
    .replace(/([\p{Script=Han}·]+)\|([\p{Script=Han}·]+)/gu, '$2')
    .replace(/\[([a-zA-Z0-9: ]+)\]/g, (_, s: string) => ` ${toned(s)}`)
    .replace(/,(?=\p{Script=Han})/gu, ', ');

function searchChinese(root: string, q: string, most: number): DictEntry[] {
  const d = chinese(root);
  const hits: { score: number; row: Row }[] = [];
  const add = (row: Row, score: number) => hits.push({ row, score: score + (d.ease.get(row[0]) ?? 0.9) + [...row[0]].length / 100 + (/^(\(?(old |erhua )?variant of|surname |used in )/.test(row[3]) ? 1 : 0) });
  if (HAN.test(q)) {
    const s = toSimplified(q.replace(/\s/g, ''));
    for (const row of d.rows) if (row[0] === s) add(row, 0);
      else if (row[0].startsWith(s)) add(row, 2);
      else if (row[0].includes(s)) add(row, 4);
      else if ([...row[0]].length > 1 && s.includes(row[0])) add(row, 6 - [...row[0]].length / 10);
  } else {
    const sound = tight(q.replace(/[1-5]/g, ''));
    const word = norm(q);
    const whole = new RegExp(`(^|[^\\p{L}])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}])`, 'iu');
    d.rows.forEach((row, i) => {
      if (sound && d.plain[i] === sound) add(row, 0.5);
      else if (whole.test(row[3])) {
        // "tea" as a whole sense comes before "tea" somewhere inside a long one.
        const senses = row[3].toLowerCase().split('; ').map((s) => s.replace(/\(.*?\)/g, '').replace(/^(to|a|an|the) /, '').trim());
        const at = senses.indexOf(word.replace(/^(to|a|an|the) /, ''));
        add(row, at === 0 ? 0.6 : at > 0 ? 1.2 : 3);
      } else if (sound.length > 2 && d.plain[i].startsWith(sound)) add(row, 3.5);
    });
  }
  hits.sort((a, b) => a.score - b.score);
  return hits.slice(0, most).map(({ row }) => ({ term: row[0], traditional: row[1], reading: row[2], meaning: tidy(row[3]), level: '', wordId: null, source: 'CC-CEDICT' }));
}

/** Instant results from what is on this computer. */
export function searchDictionary(db: Db, root: string, langId: number, query: string, most = 25): DictEntry[] {
  const lang = getLanguage(db, langId);
  const q = query.trim().slice(0, 100);
  if (!q) return [];
  const own = db.all("SELECT id, term, reading, meaning FROM words WHERE lang_id = ? AND kind = 'word' AND meaning <> ''", langId);
  const labels = wordList(lang.code)?.bands ?? [];
  const listed = new Map((wordList(lang.code)?.words ?? []).map((w) => [w.term, w]));
  const finish = (e: DictEntry): DictEntry => {
    const word = findWord(db, lang, e.term);
    const band = listed.get(e.term)?.band ?? -1;
    return { ...e, level: band >= 0 ? labels[band].label : '', wordId: word?.id ?? null };
  };
  if (lang.code === 'zh' && lang.nativeCode === 'en') return searchChinese(root, q, most).map(finish);
  const bare = plain(keyOf(q, lang.code));
  const sense = norm(q);
  const out = new Map<string, DictEntry & { score: number }>();
  const put = (term: string, reading: string, meaning: string, score: number) => {
    const old = out.get(term);
    if (!old || old.score > score) out.set(term, { term, traditional: '', reading: reading || old?.reading || '', meaning: meaning || old?.meaning || '', level: '', wordId: null, source: meaning ? 'Your words' : '', score });
  };
  const sound = (term: string) => plain(keyOf(term, lang.code));
  for (const w of own) {
    const key = sound(w.term);
    if (key === bare) put(w.term, w.reading, w.meaning, 0);
    else if (` ${norm(w.meaning)} `.includes(` ${sense} `)) put(w.term, w.reading, w.meaning, 1);
    else if (key.startsWith(bare)) put(w.term, w.reading, w.meaning, 2);
  }
  for (const w of listFor(lang)?.words ?? []) {
    if (out.size > 300) break;
    const key = sound(w.term);
    if (key === bare) put(w.term, w.reading, w.meaning, 0.1);
    else if (bare.length > 1 && key.startsWith(bare)) put(w.term, w.reading, w.meaning, 3 + w.rank / 10_000);
  }
  return [...out.values()].sort((a, b) => a.score - b.score).slice(0, most).map(({ score, ...e }) => finish(e));
}

const stripTags = (html: string) => html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, '').replace(/&nbsp;|&#160;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

export interface Sense {
  part: string;
  meanings: string[];
}

/** Reads a reply of Wiktionary's definition service for one language. */
export function readWiktionary(body: any, code: string): Sense[] {
  const entries: any[] = body?.[code] ?? (code === 'zh' ? (body?.cmn ?? []) : []);
  return entries.map((e) => ({
    part: stripTags(String(e.partOfSpeech ?? '')),
    meanings: (e.definitions ?? []).map((d: any) => stripTags(String(d.definition ?? ''))).filter(Boolean).slice(0, 6),
  })).filter((s) => s.meanings.length);
}

/** Fetches a word from the English Wiktionary and keeps the answer. */
export async function wiktionary(db: Db, langId: number, term: string): Promise<Sense[]> {
  const lang = getLanguage(db, langId);
  if (!lang.code || !term.trim()) return [];
  const word = term.trim();
  const kept = db.get('SELECT body FROM lookups WHERE lang = ? AND term = ?', lang.code, word);
  if (kept) return JSON.parse(kept.body);
  // Cards hold "le chien". The page is called "chien".
  const names = [...new Set([word, keyOf(word, lang.code), word.toLowerCase()])];
  let senses: Sense[] = [];
  for (const name of names) {
    let res: Response;
    try {
      res = await fetch(`https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(name.replace(/ /g, '_'))}`, { headers: { 'User-Agent': 'LanguageTool/0.1 (personal vocabulary app)', Accept: 'application/json' }, signal: AbortSignal.timeout(12_000) });
    } catch {
      throw new UserError('Wiktionary could not be reached. Check your internet connection.', 503);
    }
    if (res.status === 404) continue;
    if (!res.ok) throw new UserError('Wiktionary is busy. Try again in a minute.', 503);
    senses = readWiktionary(await res.json(), lang.code);
    if (senses.length) break;
  }
  db.run('INSERT OR REPLACE INTO lookups VALUES (?, ?, ?)', lang.code, word, JSON.stringify(senses));
  return senses;
}

/** Asks the AI for words, from either language. */
export async function askDictionary(db: Db, langId: number, query: string): Promise<DictEntry[]> {
  const lang = getLanguage(db, langId);
  const { entries } = await ask<{ entries: { term: string; reading: string; meaning: string }[] }>(db, {
    quick: true,
    schema: obj({ entries: list(obj({ term: str(`In ${lang.name}, dictionary form`), reading: str('Pronunciation, or empty for Latin script'), meaning: str(`In ${lang.native}, main senses separated by semicolons, with a note on when to use this word if there are several`) })) }),
    prompt: `Act as a dictionary between ${lang.native} and ${lang.name}. Look up the quoted text, which may be in either language, misspelled, or a description: "${query.trim().slice(0, 200)}".
Give the best match first and at most five entries. Give none if it means nothing.${lang.code === 'zh' ? ' Use simplified characters.' : ''}`,
  });
  return entries.filter((e) => e.term.trim()).slice(0, 5).map((e) => ({
    term: lang.code === 'zh' ? toSimplified(e.term.trim()) : e.term.trim(), traditional: '', reading: safeReading(lang.code, e.term, e.reading), meaning: e.meaning, level: '', wordId: findWord(db, lang, e.term)?.id ?? null, source: 'AI',
  }));
}

/** Sentences with a word: from the learner's own cards first, then from Tatoeba. */
export async function examplesFor(db: Db, langId: number, term: string): Promise<Example[]> {
  const lang = getLanguage(db, langId);
  const index = new WordIndex(db, lang);
  const out = new Map<string, Example>();
  const add = (e: Example) => out.size < 8 && !out.has(norm(e.text)) && out.set(norm(e.text), e);
  // Sentences the AI wrote for this word earlier.
  for (const e of written(db, langId, term)) add(e);
  const like = `%${keyOf(term, lang.code).replace(/[\\%_]/g, '\\$&')}%`;
  for (const r of db.all(
    `SELECT example AS text, example_reading AS reading, example_meaning AS meaning FROM words WHERE lang_id = ? AND example LIKE ? ESCAPE '\\'
     UNION SELECT term, reading, meaning FROM words WHERE lang_id = ? AND kind = 'sentence' AND term LIKE ? ESCAPE '\\' LIMIT 40`, langId, like, langId, like,
  )) if (contains(r.text, keyOf(term, lang.code), lang, index)) add({ text: r.text, reading: r.reading, translation: r.meaning, source: 'Your cards' });
  const iso3 = languageInfo(lang.code)?.iso3;
  if (iso3 && out.size < 6) {
    const found = await searchSentences(keyOf(term, lang.code), iso3, languageInfo(lang.nativeCode)?.iso3 ?? 'eng', lang.code === 'zh' ? 22 : 12).catch(() => []);
    const used = new Set(out.keys());
    for (let s = bestSentence(found, term, lang, index, new Set(), used); s && out.size < 6; s = bestSentence(found, term, lang, index, new Set(), used)) {
      used.add(norm(s.text));
      add({ text: s.text, reading: safeReading(lang.code, s.text, ''), translation: s.translation, source: 'Tatoeba' });
    }
  }
  return [...out.values()];
}

const examplesKey = (langId: number) => `examples:${langId}`;

function written(db: Db, langId: number, term: string): Example[] {
  const row = db.get('SELECT body FROM lookups WHERE lang = ? AND term = ?', examplesKey(langId), term);
  return row ? JSON.parse(row.body) : [];
}

export async function writeExamples(db: Db, langId: number, term: string, meaning: string): Promise<Example[]> {
  const lang = getLanguage(db, langId);
  const { examples } = await ask<{ examples: { text: string; reading: string; translation: string }[] }>(db, {
    quick: true,
    schema: obj({ examples: list(obj({ text: str(`In ${lang.name}`), reading: str('Reading, or empty for Latin script'), translation: str(`In ${lang.native}`) })) }),
    prompt: `Write three example sentences in ${lang.name} for "${term.slice(0, 80)}"${meaning ? ` (${meaning.slice(0, 200)})` : ''}. Each is short, natural, shows a different common use, and otherwise uses words this learner knows.\n\n${learnerProfile(db, lang)}`,
  });
  const made = examples.filter((e) => e.text.trim()).map((e) => ({ ...e, reading: safeReading(lang.code, e.text, e.reading), source: 'AI' }));
  db.run('INSERT OR REPLACE INTO lookups VALUES (?, ?, ?)', examplesKey(langId), term, JSON.stringify([...made, ...written(db, langId, term)]));
  return made;
}

const filling = new Map<Db, Promise<void>>();

/** Fills in missing meanings and examples of saved words in the background, so the learner never has to write them. */
export function fillWords(db: Db, langId: number, ids: number[]): Promise<void> {
  const job = (filling.get(db) ?? Promise.resolve()).then(() => fill(db, langId, ids)).catch(() => {}); // Without the AI or the internet the words simply stay as they are.
  filling.set(db, job);
  return job;
}

const thin = (w: Word) => w.kind === 'word' && (!w.meaning || !w.example || !w.exampleMeaning);

async function fill(db: Db, langId: number, ids: number[]): Promise<void> {
  const lang = getLanguage(db, langId);
  const load = () => ids.flatMap((id) => (!db.closed && db.get('SELECT 1 AS x FROM words WHERE id = ?', id) ? [getWord(db, id)] : [])).filter(thin);
  const iso3 = languageInfo(lang.code)?.iso3;
  const index = new WordIndex(db, lang);
  let failed = 0;
  for (const w of load().filter((w) => !w.example).slice(0, 60)) {
    if (!iso3 || failed > 1) break;
    try {
      const s = bestSentence(await searchSentences(keyOf(w.term, lang.code), iso3, languageInfo(lang.nativeCode)?.iso3 ?? 'eng', lang.code === 'zh' ? 18 : 10), w.term, lang, index, new Set(), new Set());
      if (db.closed) return;
      if (s) addWord(db, lang, { term: w.term, example: lang.code === 'zh' ? toSimplified(s.text) : s.text, exampleMeaning: s.translation }, { rough: true });
    } catch {
      failed++;
    }
  }
  const left = load();
  for (let i = 0; i < left.length; i += 25) {
    const batch = left.slice(i, i + 25);
    const reply = await ask<{ words: { number: number; reading: string; meaning: string; example: string; exampleReading: string; exampleMeaning: string; emoji: string }[] }>(db, {
      quick: true,
      schema: obj({ words: list(obj({ number: { type: 'number' }, reading: str(), meaning: str(`In ${lang.native}, one to three senses separated by semicolons`), example: str(`One short natural sentence in ${lang.name} with the word`), exampleReading: str(), exampleMeaning: str(`In ${lang.native}`), emoji: str('One emoji that pictures the word, or empty') })) }),
      prompt: `Fill in flashcards for these ${lang.name} words. Keep a sentence that is already given and translate it. Readings are ${lang.code === 'zh' ? 'pinyin with tone marks' : 'the usual one for the language'}, or empty for Latin script.\n\n${learnerProfile(db, lang)}\n\n${batch.map((w, n) => `${n + 1}. ${w.term}${w.meaning ? ` = ${w.meaning}` : ''}${w.example ? ` | sentence: ${w.example}` : ''}`).join('\n')}`,
    });
    if (db.closed) return;
    db.tx(() => {
      for (const r of reply.words) {
        const w = batch[r.number - 1];
        if (!w) continue;
        if (w.example && !w.exampleMeaning) db.run('UPDATE words SET example_meaning = ?, example_reading = ? WHERE id = ?', r.exampleMeaning.trim(), safeReading(lang.code, w.example, w.exampleReading), w.id);
        addWord(db, lang, { ...r, term: w.term });
      }
    });
  }
  queueMedia(db, ids);
}

/** Pages about a word in well-known dictionaries. */
export function dictionaryLinks(lang: Language, term: string): { name: string; url: string }[] {
  const word = encodeURIComponent(keyOf(term, lang.code));
  const section = encodeURIComponent((lang.code === 'zh' ? 'Chinese' : lang.name).replace(/ \(.*/, '').replace(/ /g, '_'));
  const wiki = { name: 'Wiktionary', url: `https://en.wiktionary.org/wiki/${word}#${section}` };
  if (lang.code === 'zh') return [{ name: 'MDBG', url: `https://www.mdbg.net/chinese/dictionary?page=worddict&wdrst=${lang.script === 'traditional' ? 1 : 0}&wdqb=${word}` }, wiki, { name: 'Baidu Hanyu', url: `https://hanyu.baidu.com/s?wd=${word}` }];
  if (lang.code === 'fr') return [{ name: 'WordReference', url: `https://www.wordreference.com/fren/${word}` }, { name: 'Larousse', url: `https://www.larousse.fr/dictionnaires/francais-anglais/${word}` }, wiki];
  const pair = { es: 'es/en/translation.asp?spen=', it: 'iten/', de: 'deen/', pt: 'pten/', ja: 'jaen/', ko: 'koen/', ru: 'ruen/' }[lang.code];
  return [...(pair ? [{ name: 'WordReference', url: `https://www.wordreference.com/${pair}${word}` }] : []), wiki];
}

export const bothScripts = (term: string) => ({ simplified: toSimplified(term), traditional: toTraditional(term) });
