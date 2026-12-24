import { pinyin } from 'pinyin-pro';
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

/**
 * Compares a whole spoken sentence. Recognition slips on a word or two, so this is more forgiving.
 * `tones` also compares Mandarin tones, to check the computer voice before a learner copies it.
 */
export function checkSentence(heardRaw: string, text: string, code: string, tones = false): Check {
  const sound = (s: string) => {
    if (code === 'zh') return pinyin(digits(norm(s), ZH_NUMBERS).replace(/ /g, ''), { toneType: tones ? 'num' : 'none' });
    const n = norm(s).replace(/['-]/g, ' ');
    return code === 'ja' || code === 'yue' || code === 'th' ? hiragana(n.replace(/ /g, '')) : n;
  };
  const heard = sound(heardRaw);
  if (!heard) return { verdict: 'wrong', heard: heardRaw.trim(), note: 'Nothing was heard. Try again closer to the mic.' };
  const s = similarity(heard, sound(text));
  return { verdict: s >= 0.88 ? 'correct' : s >= 0.65 ? 'close' : 'wrong', heard: heardRaw.trim(), note: '' };
}

/** Compares what was said with the word itself. */
export function checkWord(heardRaw: string, term: string, reading: string, code: string): Check {
  let heard = norm(heardRaw);
  if (!heard) return { verdict: 'wrong', heard: heardRaw.trim(), note: 'Nothing was heard. Try again closer to the mic.' };
  const wanted = [...options(term), ...options(reading)];
  if (code === 'zh') {
    heard = digits(heard, ZH_NUMBERS).replace(/ /g, '');
    const targets = options(term).map((t) => t.replace(/ /g, ''));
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
  const article = /^(el|la|los|las|le|les|l'|un|una|une|der|die|das|ein|eine|il|lo|i|gli|o|a|os|as|de|het|een|the|an|to) ?(?=\S)/;
  const strip = (s: string) => s.replace(article, '');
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
