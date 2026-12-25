import { toSimplified } from '../shared/hanzi.ts';
import { Db } from './db.ts';
import { keyOf, wordList } from './lists.ts';
import { norm } from './match.ts';
import type { GlossEntry, Language, Stage, Token } from './types.ts';

interface Known {
  id: number;
  stage: Stage;
}

/** Looks the learner's words up by spelling. */
export class WordIndex {
  private exact = new Map<string, Known>();
  private stems = new Map<string, Known>();
  private code: string;

  constructor(db: Db, lang: Language) {
    this.code = lang.code;
    for (const r of db.all("SELECT id, key, stage FROM words WHERE lang_id = ? AND kind = 'word'", lang.id)) {
      const known = { id: r.id, stage: r.stage as Stage };
      this.exact.set(r.key, known);
      const stem = this.stem(r.key);
      if (stem && !this.stems.has(stem)) this.stems.set(stem, known);
    }
  }

  private stem(w: string): string {
    // Only for alphabets, where endings change. Half the word, and at least four letters, must agree.
    return /^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{M}']+$/u.test(w) && w.length >= 5 ? w.slice(0, Math.max(4, w.length - 2)) : '';
  }

  find(surface: string): Known | null {
    return this.exact.get(keyOf(surface, this.code)) ?? null;
  }

  /** Also accepts a word with another ending. Good enough for an estimate, not for grading. */
  findLoose(surface: string): Known | null {
    const w = keyOf(surface, this.code);
    return this.exact.get(w) ?? this.stems.get(this.stem(w)) ?? null;
  }
}

const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Khmer}\p{Script=Lao}\p{Script=Myanmar}]/u;

const lists = new WeakMap<object, Set<string>>();
function listed(code: string): Set<string> {
  const list = wordList(code);
  if (!list) return new Set();
  if (!lists.has(list)) lists.set(list, new Set(list.words.map((w) => w.term)));
  return lists.get(list)!;
}

/** The built-in splitter leaves pairs such as 他是 whole. Cuts them into the fewest listed words, if that covers everything. */
function split(text: string, own: (w: string) => boolean, list: Set<string>): string[] {
  const chars = [...text];
  if (chars.length < 2 || own(text) || list.has(text)) return [text];
  const best: (string[] | null)[] = [[]];
  for (let end = 1; end <= chars.length; end++) {
    best[end] = null;
    for (let start = 0; start < end; start++) {
      const w = chars.slice(start, end).join('');
      const before = best[start];
      if (before && (own(w) || list.has(w)) && before.length + 1 < (best[end]?.length ?? Infinity)) best[end] = [...before, w];
    }
  }
  return best[chars.length] ?? [text];
}

/** Splits text into words, preferring the glossary's and the learner's own words over the built-in splitter. */
export function tokenize(text: string, lang: Language, index: WordIndex, glossary: GlossEntry[] = []): Token[] {
  if (lang.code === 'zh') {
    // Words are found in simplified characters. Each token then gets back the characters of the text.
    const plain = toSimplified(text);
    if (plain !== text && [...plain].length === [...text].length) {
      const own = [...text];
      let at = 0;
      return tokenize(plain, lang, index, glossary).map((t) => ({ ...t, text: own.slice(at, (at += [...t.text].length)).join('') }));
    }
  }
  const gloss = new Map(glossary.map((g) => [norm(lang.code === 'zh' ? toSimplified(g.surface) : g.surface), g]));
  const token = (t: string, word: boolean): Token => {
    const g = word ? gloss.get(norm(t)) ?? null : null;
    const known = word ? index.find(t) ?? (g ? index.find(g.base) : null) : null;
    return { text: t, word, wordId: known?.id ?? null, stage: known?.stage ?? null, gloss: g };
  };
  const out: Token[] = [];
  // "l'homme" and "j'ai" are two words each.
  const spaced = /^(fr|it|ca)$/.test(lang.code) ? text.replace(/(?<![\p{L}])((?:[ldjmtsnc]|qu|jusqu|lorsqu|puisqu|un|all|dell|nell|sull|dall)['’])(?=\p{L})/giu, '$1\u200b') : text;
  const segments = [...new Intl.Segmenter(lang.code || undefined, { granularity: 'word' }).segment(spaced)]
    .map((s) => ({ segment: s.segment.replaceAll('\u200b', ''), isWordLike: s.isWordLike }))
    .filter((s) => s.segment)
    .reduce<{ segment: string; isWordLike?: boolean }[]>((all, s) => {
      const last = all.at(-1);
      if (spaced !== text && last?.isWordLike && /^['’]$/.test(s.segment)) last.segment += s.segment;
      else all.push({ ...s });
      return all;
    }, []);
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    if (!s.isWordLike) {
      out.push(token(s.segment, false));
      continue;
    }
    if (NO_SPACES.test(s.segment)) {
      // Join neighbouring pieces when together they make a listed word, such as 图书 + 馆.
      let joined = s.segment;
      let best = 0;
      for (let j = i + 1; j < Math.min(segments.length, i + 5) && segments[j].isWordLike; j++) {
        joined += segments[j].segment;
        if ([...joined].length > 12) break;
        if (gloss.has(norm(joined)) || index.find(joined) || (lang.code === 'zh' && listed('zh').has(joined))) best = j - i;
      }
      if (best) {
        out.push(token(segments.slice(i, i + best + 1).map((x) => x.segment).join(''), true));
        i += best;
        continue;
      }
    }
    const pieces = lang.code === 'zh' ? split(s.segment, (w) => gloss.has(norm(w)) || !!index.find(w), listed(lang.code)) : [s.segment];
    for (const w of pieces) out.push(token(w, true));
  }
  return out;
}

/** Share of running words that the learner has started, from 0 to 1. */
export function coverage(text: string, lang: Language, index: WordIndex): number {
  let words = 0;
  let known = 0;
  for (const t of tokenize(text, lang, index)) {
    if (!t.word || /^[\p{N}\p{P}]+$/u.test(t.text)) continue;
    words++;
    const w = t.stage ?? index.findLoose(t.text)?.stage;
    if (w && w !== 'unknown') known++;
  }
  return words ? known / words : 0;
}
