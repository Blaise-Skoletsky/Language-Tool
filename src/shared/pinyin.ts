import { convert, customPinyin, pinyin } from 'pinyin-pro';
import { NEUTRAL } from './neutral.ts';

// The one place that turns characters into pinyin. The package gives many
// words a full last tone that is neutral in speech, such as péng yǒu for
// péngyou, so those words follow the HSK list.

customPinyin(NEUTRAL);

export { convert, pinyin };

const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
const HAN = /^\p{Script=Han}+$/u;
/** Here 儿 is a syllable of its own. Anywhere else at the end of a word it only adds an r. */
const CHILD = /(?:女|婴|幼|孤|少|胎|托|健|宠|新生)儿$/;

/** Cuts a run of characters into listed words, longest first. The segmenter alone takes 我在 or 他是 for one word. */
function cut(run: string, known: (word: string) => boolean): string[] {
  const chars = [...run];
  const out: string[] = [];
  for (let i = 0; i < chars.length; ) {
    let n = Math.min(5, chars.length - i);
    const word = () => chars.slice(i, i + n).join('');
    // 这个 is written together, though it is in no list.
    while (n > 1 && !known(word()) && !/^[这那哪每]个$/.test(word())) n--;
    out.push(chars.slice(i, (i += n)).join(''));
  }
  return out;
}

/** Pinyin for a sentence, with the syllables of a listed word written together: wǒ shì xuésheng. */
export function sentencePinyin(text: string, known: (word: string) => boolean): string {
  const all = pinyin(text, { type: 'array' });
  const chars = [...text];
  chars.forEach((c, i) => {
    // 得 after a verb is a light de, and 长 after it or a person means to grow.
    if (c === '得' && all[i] === 'dé' && /[很不真太更这那多好对快慢早晚]/.test(chars[i + 1] ?? '')) all[i] = 'de';
    if (c === '长' && /[得大]/.test(chars[i + 1] ?? '')) all[i] = 'zhǎng';
  });
  if (all.length !== [...text].length) return pinyin(text, { nonZh: 'consecutive' });
  const pieces = [...segmenter.segment(text)].map((s) => s.segment);
  const parts: string[] = [];
  for (let i = 0; i < pieces.length; i++) {
    // Neighbouring pieces can make a longer word, such as 图书 and 馆.
    let n = 3;
    while (n > 0 && !(pieces.length > i + n && known(pieces.slice(i, i + n + 1).join('')))) n--;
    const piece = pieces.slice(i, i + n + 1).join('');
    i += n;
    // 三个人 is not 三 and 个人.
    if (piece === '个人' && /[一二两三四五六七八九十百千几多]$/.test(parts.at(-1) ?? '')) parts.push('个', '人');
    else parts.push(...(HAN.test(piece) ? cut(piece, known) : [piece]));
  }
  let at = 0;
  const words = parts.map((part) => {
    const own = all.slice(at, (at += [...part].length));
    if (!HAN.test(part)) return part;
    if (part.length > 1 && part.endsWith('儿') && !CHILD.test(part)) own[own.length - 1] = 'r';
    // An apostrophe shows where a syllable starts with a vowel: nǚ'ér.
    return own.map((s, i) => (i && /^[aeoāáǎàēéěèōóǒò]/.test(s) ? `'${s}` : s)).join('');
  });
  return words.join(' ').replace(/\s+/g, ' ').replace(/ (?=[，。！？、；：”’）》,.!?])|(?<=[“‘（《，。！？、；：]) /g, '').trim();
}
