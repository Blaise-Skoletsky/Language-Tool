import { convert, pinyin } from './pinyin.ts';

// Turns Mandarin text into the phonetic symbols of the Kokoro 1.1 voice. The
// tones are written out here, so the voice cannot pick a wrong one by itself.
// The symbols follow the "misaki" project (Apache 2.0), which the voice was trained with.

const SYMBOL: Record<string, string> = {
  b: 'ㄅ', p: 'ㄆ', m: 'ㄇ', f: 'ㄈ', d: 'ㄉ', t: 'ㄊ', n: 'ㄋ', l: 'ㄌ', g: 'ㄍ', k: 'ㄎ', h: 'ㄏ', j: 'ㄐ', q: 'ㄑ', x: 'ㄒ',
  zh: 'ㄓ', ch: 'ㄔ', sh: 'ㄕ', r: 'ㄖ', z: 'ㄗ', c: 'ㄘ', s: 'ㄙ', a: 'ㄚ', o: 'ㄛ', e: 'ㄜ', ie: 'ㄝ', ai: 'ㄞ', ei: 'ㄟ', ao: 'ㄠ',
  ou: 'ㄡ', an: 'ㄢ', en: 'ㄣ', ang: 'ㄤ', eng: 'ㄥ', er: 'ㄦ', i: 'ㄧ', u: 'ㄨ', v: 'ㄩ', ii: 'ㄭ', iii: '十', ve: '月', ia: '压',
  ian: '言', iang: '阳', iao: '要', in: '阴', ing: '应', iong: '用', iou: '又', ong: '中', ua: '穵', uai: '外', uan: '万',
  uang: '王', uei: '为', uen: '文', ueng: '瓮', uo: '我', van: '元', vn: '云',
};

/** Splits a syllable such as "xue2" into its initial and its full final. */
export function splitSyllable(syllable: string): { initial: string; final: string; tone: string } | null {
  const m = syllable.toLowerCase().replaceAll('ü', 'v').replaceAll('u:', 'v').match(/^([a-zê]+)([0-5]?)$/);
  if (!m) return null;
  const tone = m[2] && m[2] !== '0' ? m[2] : '5';
  let s = m[1];
  if (s.startsWith('yu')) s = `v${s.slice(2)}`;
  else if (s.startsWith('yi')) s = s.slice(1);
  else if (s.startsWith('y')) s = `i${s.slice(1)}`;
  else if (s.startsWith('wu')) s = s.slice(1);
  else if (s.startsWith('w')) s = `u${s.slice(1)}`;
  const initial = s.match(/^(zh|ch|sh|[bpmfdtnlgkhjqxrzcs])/)?.[0] ?? '';
  let final = s.slice(initial.length);
  if (/^[jqx]$/.test(initial) && final.startsWith('u')) final = `v${final.slice(1)}`;
  if (final === 'i' && /^[zcs]$/.test(initial)) final = 'ii';
  else if (final === 'i' && /^(zh|ch|sh|r)$/.test(initial)) final = 'iii';
  const full: Record<string, string> = { iu: 'iou', ui: 'uei', un: 'uen', ue: 've', io: 'o', ven: 'vn' };
  final = full[final] ?? final;
  return SYMBOL[final] && (!initial || SYMBOL[initial]) ? { initial, final, tone } : null;
}

const DIGITS = '零一二三四五六七八九';

/** Writes a number in characters, so it gets a pronunciation. */
export function chineseNumber(raw: string): string {
  const [whole, fraction] = raw.split('.');
  const tail = fraction ? `点${[...fraction].map((d) => DIGITS[+d]).join('')}` : '';
  if (whole.length > 8 || /^0\d/.test(whole)) return [...whole].map((d) => DIGITS[+d]).join('') + tail;
  const group = (n: number): string => {
    let out = '';
    let zero = false;
    for (const [unit, name] of [[1000, '千'], [100, '百'], [10, '十'], [1, '']] as const) {
      const d = Math.floor(n / unit) % 10;
      if (d) {
        out += `${zero ? '零' : ''}${DIGITS[d]}${name}`;
        zero = false;
      } else if (out) zero = true;
    }
    return out;
  };
  const n = Number(whole);
  if (n === 0) return `零${tail}`;
  const high = Math.floor(n / 10000);
  const low = n % 10000;
  const text = (high ? `${group(high)}万` : '') + (high && low && low < 1000 ? '零' : '') + (low ? group(low) : '');
  return text.replace(/^一十/, '十') + tail;
}

interface Spoken {
  word: string;
  syllables: string[];
}

/** Third-tone sandhi: a third tone before another third tone is said as a second tone. */
function sandhi(phrase: Spoken[]): void {
  const flat = phrase.flatMap((w, wi) => w.syllables.map((_, si) => ({ wi, si })));
  const tone = (i: number) => phrase[flat[i].wi].syllables[flat[i].si].slice(-1);
  const third = flat.map((_, i) => tone(i) === '3');
  for (let i = 0; i + 1 < flat.length; i++) {
    const sameWord = flat[i].wi === flat[i + 1].wi;
    const short = phrase[flat[i].wi].syllables.length === 1;
    if (third[i] && third[i + 1] && (sameWord || short)) {
      const w = phrase[flat[i].wi];
      w.syllables[flat[i].si] = `${w.syllables[flat[i].si].slice(0, -1)}2`;
    }
  }
}

const PUNCTUATION: Record<string, string> = {
  '，': ',', '、': ',', '。': '.', '．': '.', '！': '!', '？': '?', '：': ':', '；': ';', '…': '…', '（': '(', '）': ')', '“': '“', '”': '”',
  ',': ',', '.': '.', '!': '!', '?': '?', ':': ':', ';': ';',
};

/**
 * Returns null when part of the text has no known reading, such as Latin
 * letters. A reading from the card wins over the dictionary's guess.
 */
export function mandarinPhonemes(input: string, reading = ''): string | null {
  const text = input
    .replace(/(\d{4})(?=年)/g, (y) => [...y].map((d) => DIGITS[+d]).join(''))
    .replace(/\d+(\.\d+)?/g, chineseNumber)
    .replace(/\s+/g, '');
  const chars = [...text];
  let sounds = pinyin(text, { type: 'array', toneType: 'num', toneSandhi: true });
  const given = reading.trim().split(/[\s'’]+/).map((s) => convert(s, { format: 'symbolToNum' }));
  if (reading && given.length === chars.length && given.every((s) => splitSyllable(s))) sounds = given;
  if (sounds.length !== chars.length) return null;
  let out = '';
  let phrase: Spoken[] = [];
  const flush = () => {
    sandhi(phrase);
    out += phrase
      .map((w) => w.syllables.map((s) => {
        const p = splitSyllable(s)!;
        return `${p.initial ? SYMBOL[p.initial] : ''}${SYMBOL[p.final]}${p.tone}`;
      }).join(''))
      .join('/');
    phrase = [];
  };
  let at = 0;
  for (const seg of new Intl.Segmenter('zh', { granularity: 'word' }).segment(text)) {
    const n = [...seg.segment].length;
    if (/^\p{Script=Han}+$/u.test(seg.segment)) {
      const syllables = sounds.slice(at, at + n);
      if (!syllables.every((s) => splitSyllable(s))) return null;
      phrase.push({ word: seg.segment, syllables });
    } else {
      flush();
      for (const c of seg.segment) {
        if (/[\p{L}\p{N}]/u.test(c)) return null;
        const p = PUNCTUATION[c];
        if (p) out += /[,.!?:;]/.test(p) ? `${p} ` : p;
      }
    }
    at += n;
  }
  flush();
  return out.trim() || null;
}

const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{M}]/gu, '').normalize('NFC');

/**
 * Checks a pinyin reading against the dictionary, one character at a time. A
 * syllable is accepted if it is any listed reading of its character, or a
 * neutral tone of one.
 */
export function pinyinFits(text: string, reading: string): boolean {
  const chars = [...text].filter((c) => /\p{Script=Han}/u.test(c));
  if (/[A-Za-z0-9]/.test(text) || !chars.length) return true; // Not a case this can judge.
  const toneless = (s: string) => s.normalize('NFD').replace(/[\u0300\u0301\u0304\u030c]/g, '').normalize('NFC');
  let rest = [bare(reading.replace(/[’']/g, ''))];
  for (const c of chars) {
    const listed = pinyin(c, { multiple: true, type: 'array' }).map(bare);
    const all = new Set([...listed, ...listed.map(toneless)]);
    // 一 and 不 change tone with the next syllable, and dictionaries differ on writing that.
    if (c === '一') ['yí', 'yì'].forEach((s) => all.add(s));
    if (c === '不') ['bú'].forEach((s) => all.add(s));
    if (c === '儿') all.add('r');
    rest = [...new Set(rest.flatMap((r) => [...all].filter((s) => s && r.startsWith(s)).map((s) => r.slice(s.length))))];
    if (!rest.length) return false;
  }
  return rest.includes('');
}
