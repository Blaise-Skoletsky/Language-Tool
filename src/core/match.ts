import { pinyin } from '../shared/pinyin.ts';
import { toSimplified } from '../shared/hanzi.ts';
import type { Verdict } from './types.ts';

export interface Check {
  verdict: Verdict;
  heard: string;
  note: string;
}

const EN_NUMBERS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const ZH_NUMBERS = [...'零一二三四五六七八九十'];

/** Lower-cases, drops punctuation and accents of width, and squeezes spaces. */
export function norm(s: string): string {
  return s.normalize('NFKC').toLocaleLowerCase().replace(/[’‘`]/g, "'").replace(/[^\p{L}\p{M}\p{N}' ]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

export function similarity(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  if (!x.length || !y.length) return x.length === y.length ? 1 : 0;
  let prev = y.map((_, i) => i + 1);
  prev.unshift(0);
  for (let i = 1; i <= x.length; i++) {
    const row = [i];
    for (let j = 1; j <= y.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return 1 - prev[y.length] / Math.max(x.length, y.length);
}

const CYRILLIC = 'абвгдђежзијклљмнњопрстћуфхцчџш';
const SERBIAN = ['a', 'b', 'v', 'g', 'd', 'đ', 'e', 'ž', 'z', 'i', 'j', 'k', 'l', 'lj', 'm', 'n', 'nj', 'o', 'p', 'r', 's', 't', 'ć', 'u', 'f', 'h', 'c', 'č', 'dž', 'š'];

/**
 * Speech recognition often writes the right sounds in a neighbour's script: Serbian in Latin letters, or Telugu
 * in Hindi ones. The scripts of India sit in blocks of the same order, so their letters can be compared by place.
 */
export function oneScript(s: string, code: string): string {
  if (code === 'sr') return s.replace(/[а-џ]/g, (c) => SERBIAN[CYRILLIC.indexOf(c)] ?? c);
  if (!['as', 'bn', 'gu', 'hi', 'kn', 'ml', 'mr', 'ne', 'pa', 'sa', 'ta', 'te'].includes(code)) return s;
  return s.replace(/[\u0900-\u0d7f]/g, (c) => String.fromCharCode(0x900 + (c.charCodeAt(0) & 0x7f)));
}

const digits = (s: string, words: string[]) => s.replace(/\b(\d|10)\b/g, (d) => words[Number(d)]);
const hiragana = (s: string) => s.replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

function options(text: string): string[] {
  const bare = text.replace(/[([（【][^)\]）】]*[)\]）】]/g, ' ');
  return [...new Set([...bare.split(/[,;/|、；，\n]|\bor\b/), text].map(norm).filter(Boolean))];
}

function fuzzy(heard: string, wanted: string[]): Verdict {
  let best = 0;
  for (const w of wanted) {
    if (heard === w) return 'correct';
    const s = similarity(heard, w);
    // One slipped letter in a longer word is the recogniser's spelling, not the learner's mistake.
    if (w.length >= 5 && s >= 0.85) return 'correct';
    best = Math.max(best, w.length >= 3 ? s : 0);
  }
  return best >= 0.6 ? 'close' : 'wrong';
}

const LATIN = /^[\p{Script=Latin}\p{M}\p{N}\p{P}\s]+$/u;
const letters = (s: string) => s.normalize('NFD').replace(/[^\p{L}]/gu, '').toLowerCase();

/**
 * Compares typed pinyin with the right one. Spelling is enough, because many
 * keyboards have no tone marks. Tones that were typed, as marks or numbers, must be right.
 */
function checkPinyin(typed: string, right: string[]): Check | null {
  // "v" and "u:" are the usual ways to type ü.
  const plain = (s: string) => letters(s.normalize('NFC').toLowerCase().replace(/[üǖǘǚǜ]|u:/g, 'v'));
  const loose = (s: string) => plain(s).replace(/v/g, 'u');
  const tones = (s: string) => {
    const marks = [...s.normalize('NFD')].flatMap((c) => ({ '\u0304': 1, '\u0301': 2, '\u030c': 3, '\u0300': 4 })[c] ?? (/[1-4]/.test(c) ? Number(c) : []));
    return marks.join('');
  };
  const hit = right.find((r) => plain(r) === plain(typed)) ?? right.find((r) => loose(r) === loose(typed));
  if (!hit) return null;
  const ok = !tones(typed) || tones(typed) === tones(hit);
  return { verdict: ok ? 'correct' : 'close', heard: typed.trim(), note: ok ? (typed.trim() === hit ? '' : `With tones: ${hit.replace(/ (?=\p{P})/gu, '')}`) : `The letters are right. The tones are ${hit}.` };
}

/** Checks an answer from the keyboard. Missing accents are fine, and the note shows the full spelling. */
export function checkTyped(typed: string, term: string, reading: string, code: string, sentence: boolean): Check {
  const spoken = () => (sentence ? checkSentence(typed, term, code) : checkWord(typed, term, reading, code));
  if (!typed.trim()) return { verdict: 'wrong', heard: '', note: 'Type an answer first.' };
  if (code === 'zh' && LATIN.test(typed)) {
    const right = [reading, ...(sentence ? [term] : options(term)).map((t) => pinyin(t))].filter(Boolean);
    const exact = checkPinyin(typed, right);
    if (exact) return exact;
    const best = Math.max(...right.map((r) => similarity(letters(typed).replace(/\p{M}/gu, ''), letters(r))));
    return { verdict: best >= (sentence ? 0.88 : 1) ? 'correct' : best >= 0.7 ? 'close' : 'wrong', heard: typed.trim(), note: '' };
  }
  const first = spoken();
  if (first.verdict === 'correct' || !LATIN.test(typed)) return first;
  const bare = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/œ/gi, 'oe').replace(/æ/gi, 'ae').replace(/ß/g, 'ss').replace(/ø/gi, 'o').replace(/ł/gi, 'l');
  const again = sentence ? checkSentence(bare(typed), bare(term), code) : checkWord(bare(typed), bare(term), bare(reading), code);
  return again.verdict === 'correct' ? { verdict: 'correct', heard: typed.trim(), note: `With accents: ${term}` } : first;
}

/**
 * Compares a whole spoken sentence. Recognition slips on a word or two, so this is more forgiving.
 * `tones` also compares Mandarin tones, to check the computer voice before a learner copies it.
 */
export function checkSentence(heardRaw: string, text: string, code: string, tones = false): Check {
  const sound = (s: string) => {
    if (code === 'zh') return pinyin(digits(norm(toSimplified(s)), ZH_NUMBERS).replace(/ /g, ''), { toneType: tones ? 'num' : 'none' });
    const n = oneScript(norm(s), code).replace(/['-]/g, ' ');
    return code === 'ja' || code === 'yue' || code === 'th' ? hiragana(n.replace(/ /g, '')) : n;
  };
  const heard = sound(heardRaw);
  if (!heard) return { verdict: 'wrong', heard: heardRaw.trim(), note: 'Nothing was heard. Try again closer to the mic.' };
  const s = similarity(heard, sound(text));
  return { verdict: s >= 0.88 ? 'correct' : s >= 0.65 ? 'close' : 'wrong', heard: heardRaw.trim(), note: '' };
}

const ARTICLE = /^(el|la|los|las|le|les|l'|un|una|une|der|die|das|ein|eine|il|lo|i|gli|o|a|os|as|de|het|een|the|an|to) ?(?=\S)/;

/** Everything a learner may say for a word, with and without its article. */
export function spokenForms(term: string, code: string): string[] {
  const forms = options(code === 'zh' ? toSimplified(term) : term).filter((f) => f.length < 40);
  // The last option is the whole text, which nobody says when it lists several.
  const single = forms.length > 1 ? forms.slice(0, -1) : forms;
  if (code === 'zh') return single.map((f) => f.replace(/ /g, ''));
  return [...new Set(single.flatMap((f) => [f, f.replace(ARTICLE, '')]))];
}

/** Compares what was said with the word itself. */
export function checkWord(heardRaw: string, term: string, reading: string, code: string): Check {
  let heard = oneScript(norm(heardRaw), code);
  if (!heard) return { verdict: 'wrong', heard: heardRaw.trim(), note: 'Nothing was heard. Try again closer to the mic.' };
  const wanted = [...options(term), ...options(reading)].map((o) => oneScript(o, code));
  if (code === 'zh') {
    heard = digits(toSimplified(heard), ZH_NUMBERS).replace(/ /g, '');
    const targets = options(toSimplified(term)).map((t) => t.replace(/ /g, ''));
    if (targets.includes(heard)) return { verdict: 'correct', heard: heardRaw.trim(), note: '' };
    // Speech recognition writes a lone syllable as any character with that sound, so compare the sounds.
    const said = pinyin(heard);
    const saidPlain = pinyin(heard, { toneType: 'none' });
    if (targets.some((t) => pinyin(t) === said) || (reading && norm(reading).replace(/ /g, '') === norm(said).replace(/ /g, ''))) {
      return { verdict: 'correct', heard: said, note: '' };
    }
    if (targets.some((t) => pinyin(t, { toneType: 'none' }) === saidPlain)) {
      return { verdict: 'close', heard: said, note: 'The syllables are right. Listen again and check your tones.' };
    }
    const best = Math.max(...targets.map((t) => similarity(saidPlain, pinyin(t, { toneType: 'none' }))));
    return { verdict: best >= 0.8 ? 'close' : 'wrong', heard: said, note: '' };
  }
  if (code === 'ja' || code === 'yue') heard = heard.replace(/ /g, '');
  if (code === 'ja') {
    const kana = wanted.map(hiragana);
    const verdict = fuzzy(hiragana(heard), [...kana, ...wanted]);
    const note = verdict === 'wrong' && /\p{Script=Han}/u.test(heard) ? 'This may be another word with the same sound. Compare with the recording.' : '';
    return { verdict, heard: heardRaw.trim(), note };
  }
  // A learner may say "perro" for "el perro", or the other way round.
  const strip = (s: string) => s.replace(ARTICLE, '');
  return { verdict: fuzzy(strip(heard), wanted.map(strip)), heard: heardRaw.trim(), note: '' };
}

const FILLER = /^(to be|to|a|an|the|it is|it's|it means|that means|means)\s+/;

/** Compares what was said with the meaning, accepting any one of its listed senses. */
export function checkMeaning(heardRaw: string, meaning: string): Check {
  const strip = (s: string) => {
    let out = digits(s, EN_NUMBERS);
    while (FILLER.test(out)) out = out.replace(FILLER, '');
    return out;
  };
  const heard = strip(norm(heardRaw));
  if (!heard) return { verdict: 'wrong', heard: heardRaw.trim(), note: 'Nothing was heard. Try again closer to the mic.' };
  const wanted = options(meaning).map(strip).filter(Boolean);
  const said = [heard, ...options(heardRaw).map(strip)];
  let best: Verdict = 'wrong';
  for (const s of said) {
    const padded = ` ${s} `;
    if (wanted.some((w) => padded.includes(` ${w} `) && s.length <= w.length + 25 && !/ (not|never|no) /.test(padded.replace(` ${w} `, ' ')))) best = 'correct';
    const v = fuzzy(s, wanted);
    if (v === 'correct' || (v === 'close' && best === 'wrong')) best = v;
  }
  const note = best === 'correct' ? '' : 'Another way of saying it may still be right. Ask the AI or mark it yourself.';
  return { verdict: best, heard: heardRaw.trim(), note };
}
