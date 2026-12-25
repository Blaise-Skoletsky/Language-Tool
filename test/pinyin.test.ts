import assert from 'node:assert/strict';
import { test } from 'node:test';
import { wordList } from '../src/core/lists.ts';
import { safeReading } from '../src/core/words.ts';
import { mandarinPhonemes } from '../src/shared/mandarin.ts';
import { pinyin } from '../src/shared/pinyin.ts';
import './helpers.ts';

test('sentences get neutral tones and whole words', () => {
  for (const [text, reading] of [
    ['他是我朋友。', 'tā shì wǒ péngyou。'], ['我是学生。', 'wǒ shì xuésheng。'], ['谢谢你的帮助！', 'xièxie nǐ de bāngzhù！'],
    ['这个东西很贵。', 'zhège dōngxi hěn guì。'], ['你去哪儿？', 'nǐ qù nǎr？'], ['三个人。', 'sān gè rén。'], ['他长得很高。', 'tā zhǎng de hěn gāo。'], ['你说得对。', 'nǐ shuō de duì。'], ['我女儿在家。', 'wǒ nǚ\'ér zài jiā。'],
  ]) assert.equal(safeReading('zh', text, ''), reading);
});

test('the voice says a neutral tone too', () => {
  assert.match(mandarinPhonemes('朋友')!, /5$/);
});

test('pinyin agrees with the HSK list on neutral tones', () => {
  const wrong = wordList('zh')!.words.filter((w) => w.band >= 0 && [...w.term].length > 1 && !w.term.includes('不')).filter((w) => {
    const [a, b] = [w.reading.toLowerCase().split(/\s+/), pinyin(w.term, { type: 'array', toneSandhi: false })];
    return a.length === b.length && a.some((s, i) => s !== b[i] && s === s.normalize('NFD').replace(/[\u0300\u0301\u0304\u030c]/g, '').normalize('NFC') && !/[̀́̄̌]/.test(s.normalize('NFD')));
  });
  assert.ok(wrong.length < 10, wrong.map((w) => `${w.term} ${w.reading}`).join(', '));
  assert.ok(wordList('zh')!.words.every((w) => !/[:˙0-9]/.test(w.reading)));
});
