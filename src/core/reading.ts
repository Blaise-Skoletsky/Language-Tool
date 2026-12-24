import { wordList } from './lists.ts';
import { ask } from './ai/cli.ts';
import { list, obj, str } from './ai/schema.ts';
import { Db, UserError, type Row } from './db.ts';
import { coverage, tokenize, WordIndex } from './text.ts';
import { learnerProfile, sampleWords } from './tutor.ts';
import { getLanguage, missed } from './words.ts';
import type { FoundText, GlossEntry, ReadingText } from './types.ts';

function toText(r: Row): ReadingText {
  return { id: r.id, title: r.title, created: r.created, finished: r.finished, rating: r.rating, ...JSON.parse(r.body) };
}

export function getText(db: Db, id: number): ReadingText {
  const row = db.get('SELECT * FROM texts WHERE id = ?', id);
  if (!row) throw new UserError('That text no longer exists.', 404);
  return toText(row);
}

export function openText(db: Db, id: number) {
  const row = db.get('SELECT lang_id FROM texts WHERE id = ?', id);
  const text = getText(db, id);
  const lang = getLanguage(db, row!.lang_id);
  const index = new WordIndex(db, lang);
  const tokens = text.sentences.map((s) => tokenize(s.text, lang, index, text.glossary));
  return { text, tokens, coverage: coverage(text.sentences.map((s) => s.text).join(' '), lang, index) };
}

export function listTexts(db: Db, langId: number) {
  return db.all('SELECT id, title, created, finished, rating FROM texts WHERE lang_id = ? ORDER BY created DESC LIMIT 60', langId);
}

type Draft = Pick<ReadingText, 'title' | 'sentences' | 'glossary' | 'questions'>;

export async function writeText(db: Db, langId: number, topic: string, length: number, now = Date.now()): Promise<number> {
  const lang = getLanguage(db, langId);
  const n = Math.max(40, Math.min(500, Math.round(length) || 120));
  const targets = [...sampleWords(db, langId, 'learning', 12, 'w.last_review'), ...sampleWords(db, langId, 'unknown', 5, 'w.id')].map((r) => String(r.term));
  const draft = await ask<Draft>(db, {
    schema: obj({
      title: str(`Title in ${lang.name}`),
      sentences: list(obj({ text: str(`One sentence in ${lang.name}, with its punctuation`), translation: str(`In ${lang.native}`) })),
      glossary: list(obj({ surface: str('Exactly as it appears in the text'), base: str('Dictionary form'), reading: str('Pronunciation, or empty for Latin script'), meaning: str(`Short meaning here, in ${lang.native}`) })),
      questions: list(obj({ question: str(`In simple ${lang.name}`), answer: str(`Short answer in ${lang.name}`) })),
    }),
    prompt: `Write a text for a learner of ${lang.name} to read.

${learnerProfile(db, lang)}

TOPIC: ${topic.trim().slice(0, 500) || 'Something interesting to an adult: a small story, a surprising fact, or a scene from daily life.'}
LENGTH: about ${n} words.

RULES
- About 95 of every 100 running words should be ones the learner has started. If the lists are too short for that, use the most common words of ${lang.name} and very short sentences.
- Work in as many of these practice words as fit naturally: ${targets.join(', ') || '(none)'}
- Repeat each new word two or three times so it can be learned from context.
- It must read as natural ${lang.name} with a point to it, not a list of example sentences.
- The glossary covers every different word in the text except names, in the form it has there. Split the text into words the way a dictionary would.
- Add three short questions about the content.`,
  });
  const sentences = draft.sentences.filter((s) => s.text.trim());
  if (!sentences.length) throw new UserError('The AI did not return a text. Try again.', 502);
  return db.run(
    'INSERT INTO texts (lang_id, title, body, created) VALUES (?, ?, ?, ?)',
    langId, draft.title.trim() || 'Untitled', JSON.stringify({ sentences, glossary: draft.glossary, questions: draft.questions }), now,
  ).id;
}

/** Saves a text the learner pasted, so it can be read with the same colours and word lookup. */
export function pasteText(db: Db, langId: number, title: string, body: string, now = Date.now()): number {
  const lang = getLanguage(db, langId);
  const text = body.trim().slice(0, 40_000);
  if (!text) throw new UserError('Paste some text first.');
  const sentences = [...new Intl.Segmenter(lang.code || undefined, { granularity: 'sentence' }).segment(text)]
    .map((s) => ({ text: s.segment.trim(), translation: '' }))
    .filter((s) => s.text);
  return db.run(
    'INSERT INTO texts (lang_id, title, body, created) VALUES (?, ?, ?, ?)',
    langId, title.trim().slice(0, 200) || sentences[0].text.slice(0, 40), JSON.stringify({ sentences, glossary: [], questions: [] }), now,
  ).id;
}

/**
 * Ends a reading. Words that were looked up come back to the flashcards today.
 * Words read without help get no credit, because reading a word does not show
 * that the learner can say it.
 */
export function finishText(db: Db, id: number, lookedUp: number[], now = Date.now()): { back: number } {
  return db.tx(() => {
    if (getText(db, id).finished) return { back: 0 };
    db.run('UPDATE texts SET finished = ? WHERE id = ?', now, id);
    const helped = new Set(lookedUp);
    for (const word of helped) missed(db, word, now);
    return { back: helped.size };
  });
}

export async function lookUp(db: Db, langId: number, surface: string, sentence: string): Promise<GlossEntry> {
  const lang = getLanguage(db, langId);
  return ask(db, {
    quick: true,
    schema: obj({ surface: str(), base: str('Dictionary form'), reading: str('Pronunciation, or empty for Latin script'), meaning: str(`Short meaning in this sentence, in ${lang.native}`) }),
    prompt: `Explain one ${lang.name} word to a learner. Word: "${surface.slice(0, 80)}". Sentence: "${sentence.slice(0, 600)}". Keep "surface" as given.`,
  });
}

// ---- Real texts on the web -------------------------------------------------

export function publicUrl(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const host = url.hostname;
  const isPublic = /\.[a-z]{2,}$/i.test(host) && !/(^|\.)(localhost|local|internal|lan|home|arpa)$/i.test(host);
  return url.protocol === 'https:' && isPublic && !url.port && !url.username ? url : null;
}

export function pageText(html: string): string {
  const main = html.match(/<(article|main)\b[\s\S]*<\/\1>/i)?.[0] ?? html;
  return main
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|nav|header|footer|noscript|svg|aside|form)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => (Number(n) < 0x110000 ? String.fromCodePoint(Number(n)) : ' '))
    .replace(/&\w+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Pages for learners mix in translations and menus. Keeps only the parts written in the language itself. */
export function ownLines(page: string, code: string): string {
  const script = { zh: 'Han', yue: 'Han', ja: 'Han}\\p{Script=Hiragana}\\p{Script=Katakana', ko: 'Hangul', ru: 'Cyrillic', uk: 'Cyrillic', el: 'Greek', ar: 'Arabic', he: 'Hebrew', hi: 'Devanagari', th: 'Thai' }[code];
  if (script) return (page.match(new RegExp(`[\\p{Script=${script}}\\p{N}\\p{P}\\s]+`, 'gu')) ?? []).join(' ');
  const list = wordList(code);
  if (!list || code === 'en') return page;
  const common = new Set(list.words.filter((w) => w.rank <= 150).map((w) => w.term));
  const english = new Set('the of and to in is you that it he was for are with they this have from or had by but what were we when your can said there an each which she how their if will up other about out then them these so some her would make like him has look two more write go see no way could my than been who its now find long did get come made may part'.split(' '));
  return page.split(/(?<=[.!?…»"])\s+/).filter((line) => {
    const words = line.toLowerCase().match(/\p{L}+/gu) ?? [];
    return words.filter((w) => common.has(w)).length > words.filter((w) => english.has(w)).length;
  }).join(' ');
}

async function readPage(raw: string): Promise<string | null> {
  let url = publicUrl(raw);
  for (let hop = 0; url && hop < 5; hop++) {
    let res: Response;
    try {
      res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15_000), headers: { 'User-Agent': 'Mozilla/5.0 (LanguageTool personal reader)', Accept: 'text/html' } });
    } catch {
      return null;
    }
    const next = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && next) {
      url = publicUrl(new URL(next, url).href);
      continue;
    }
    if (!res.ok || !/html|text\/plain/.test(res.headers.get('content-type') ?? '')) return null;
    const html = new TextDecoder(res.headers.get('content-type')?.match(/charset=([\w-]+)/i)?.[1] ?? 'utf-8').decode((await res.arrayBuffer()).slice(0, 3_000_000));
    return pageText(html);
  }
  return null;
}

export async function findTexts(db: Db, langId: number, topic: string, now = Date.now()): Promise<FoundText[]> {
  const lang = getLanguage(db, langId);
  const { texts } = await ask<{ texts: { title: string; url: string; source: string; why: string }[] }>(db, {
    web: true,
    schema: obj({ texts: list(obj({ title: str(), url: str('Full https address of the text itself'), source: str('Name of the site'), why: str(`One sentence in ${lang.native}: what it is about and why it suits this level`) })) }),
    prompt: `Search the web for real texts in ${lang.name} that this learner can read now.

${learnerProfile(db, lang)}

TOPIC: ${topic.trim().slice(0, 500) || 'Anything interesting to an adult.'}

Find up to 8 pages. Each must be free to read without an account, be written in ${lang.name}, and be one specific article, story or graded reader, not a home page or a list. For a beginner prefer graded readers, children's stories and easy-news sites. Give only addresses that you saw in search results. Never guess an address.`,
  });
  const index = new WordIndex(db, lang);
  const checked = await Promise.all(
    texts.slice(0, 10).filter((t) => publicUrl(t.url)).map(async (t) => {
      let page: string | null = null;
      try {
        page = await readPage(t.url);
      } catch {
        // An unknown text encoding. The link is still shown, marked as unchecked.
      }
      const readable = page !== null && ownLines(page, lang.code).length > (lang.code === 'zh' || lang.code === 'ja' ? 40 : 150);
      return {
        ...t,
        coverage: readable ? coverage(ownLines(page!, lang.code).slice(0, 20_000), lang, index) : null,
        checked: readable ? '' : 'The app could not open this page, so check the link and level yourself.',
      };
    }),
  );
  checked.sort((a, b) => (b.coverage ?? -1) - (a.coverage ?? -1));
  if (!checked.length) throw new UserError('No suitable texts were found. Try another topic.', 502);
  db.tx(() => {
    for (const { url, ...body } of checked) {
      db.run('INSERT INTO links (lang_id, url, body, created) VALUES (?, ?, ?, ?) ON CONFLICT (lang_id, url) DO UPDATE SET body = excluded.body, created = excluded.created', langId, url, JSON.stringify(body), now);
    }
  });
  return listLinks(db, langId);
}

export function listLinks(db: Db, langId: number): FoundText[] {
  return db.all('SELECT * FROM links WHERE lang_id = ? ORDER BY created DESC, id LIMIT 40', langId).map((r) => ({ id: r.id, url: r.url, ...JSON.parse(r.body) }));
}
