import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';
import { wordList } from './lists.ts';

// Turns a web page into plain paragraphs in the language being learned.

export interface Article {
  title: string;
  paragraphs: string[];
}

const BLOCK = 'p, li, h1, h2, h3, h4, h5, h6, blockquote, div, section, article, td, dd, dt, pre, figcaption';
const squeeze = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Finds the main text of a page and leaves out menus, comments and advertising. */
export function readArticle(html: string): Article {
  const { document } = parseHTML(/<html/i.test(html) ? html : `<html><body>${html}</body></html>`);
  const pageTitle = squeeze(document.querySelector('title')?.textContent ?? '');
  document.querySelectorAll('script, style, noscript, rt, rp').forEach((e: Element) => e.remove());
  let found: { title?: string | null; content?: string | null } | null = null;
  try {
    found = new Readability(document.cloneNode(true) as any, { charThreshold: 100 }).parse();
  } catch {
    // An unusual page. Its whole body is used.
  }
  const body = found?.content ? parseHTML(`<html><body>${found.content}</body></html>`).document.body : document.body;
  const paragraphs: string[] = [];
  let line = '';
  const flush = () => {
    if (squeeze(line)) paragraphs.push(squeeze(line));
    line = '';
  };
  const walk = (node: any) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) line += child.textContent;
      else if (child.nodeType === 1) {
        const block = child.matches(BLOCK) || child.localName === 'br';
        if (block) flush();
        walk(child);
        if (block) flush();
      }
    }
  };
  if (body) walk(body);
  flush();
  return { title: squeeze(found?.title ?? '') || pageTitle, paragraphs };
}

const SCRIPTS: Record<string, string[]> = {
  zh: ['Han'], yue: ['Han'], ja: ['Han', 'Hiragana', 'Katakana'], ko: ['Hangul', 'Han'], ru: ['Cyrillic'], uk: ['Cyrillic'], bg: ['Cyrillic'], el: ['Greek'], ar: ['Arabic'], fa: ['Arabic'], he: ['Hebrew'], hi: ['Devanagari'], th: ['Thai'],
};
const ENGLISH = new Set('the of and to in is you that it he was for are with they this have from or had by but what were we when your can said there an each which she how their if will up other about out then them these so some her would make like him has look two more write go see no way could my than been who its now find long did get come made may part'.split(' '));

export function sentencesOf(text: string, code: string): string[] {
  return [...new Intl.Segmenter(code || undefined, { granularity: 'sentence' }).segment(text)].map((s) => s.segment.trim()).filter(Boolean);
}

/** Pages for learners mix in translations, pinyin and buttons. Keeps what is written in the language itself. */
export function ownText(paragraphs: string[], code: string): string[] {
  const scripts = SCRIPTS[code];
  if (scripts) {
    const own = new RegExp(`[${scripts.map((s) => `\\p{Script=${s}}`).join('')}]`, 'gu');
    const out: string[] = [];
    for (const p of paragraphs) {
      const mine = p.match(own)?.length ?? 0;
      const latin = p.match(/[\p{Script=Latin}\p{M}]+/gu)?.length ?? 0;
      if (!mine) continue;
      // A name or two in Latin letters belongs to the text. More than that is a translation or a reading.
      if (latin * 2 <= mine) out.push(p);
      else out.push(squeeze(p.replace(/\([^)]*\p{Script=Latin}[^)]*\)|（[^）]*\p{Script=Latin}[^）]*）/gu, ' ').replace(/[\p{Script=Latin}\p{M}'’-]+(?:[\s,.;:!?"'’-]+[\p{Script=Latin}\p{M}'’-]+)*[.!?]?/gu, ' ')));
    }
    return out.filter((p) => own.test(p) || ((own.lastIndex = 0), own.test(p)));
  }
  const list = wordList(code);
  if (!list || code === 'en') return paragraphs;
  const common = new Set(list.words.filter((w) => w.rank <= 300).map((w) => w.term));
  return paragraphs.map((p) => sentencesOf(p, code).filter((s) => {
    const words = s.toLowerCase().match(/\p{L}+/gu) ?? [];
    const mine = words.filter((w) => common.has(w)).length;
    const english = words.filter((w) => ENGLISH.has(w)).length;
    return words.length > 0 && (mine > english || (english === 0 && words.length < 6));
  }).join(' ')).filter(Boolean);
}
