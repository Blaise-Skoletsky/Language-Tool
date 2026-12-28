import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { expectWord } from '../src/core/expect.ts';
import { setDataRoot } from '../src/core/lists.ts';
import type { Language } from '../src/core/types.ts';
import { pinyin } from '../src/shared/pinyin.ts';
import { checkMeaning, checkSentence, checkWord } from '../src/core/match.ts';
import { chineseNumber, mandarinPhonemes, pinyinFits } from '../src/shared/mandarin.ts';

const word = (heard: string, term: string, reading = '', code = 'zh') => checkWord(heard, term, reading, code).verdict;
const meaning = (heard: string, gloss: string) => checkMeaning(heard, gloss).verdict;

test('Mandarin answers are compared by sound', () => {
  assert.equal(word('你好。', '你好'), 'correct');
  assert.equal(word('鸡', '水', 'shuǐ'), 'wrong');
  assert.equal(word('睡', '水', 'shuǐ'), 'close');
  assert.equal(word('买', '卖', 'mài'), 'close');
  assert.equal(word('他', '她', 'tā'), 'correct');
  assert.equal(word('3', '三', 'sān'), 'correct');
  assert.equal(word('學習', '学习', 'xué xí'), 'correct');
  assert.equal(word('苹果', '学习', 'xué xí'), 'wrong');
  assert.equal(word('', '水'), 'wrong');
});

test('French answers allow for articles and accents of spelling', () => {
  assert.equal(word('Le chien.', 'le chien', '', 'fr'), 'correct');
  assert.equal(word('chien', 'le chien', '', 'fr'), 'correct');
  assert.equal(word("L'eau", "l'eau", '', 'fr'), 'correct');
  assert.equal(word('Bibliothèques', 'la bibliothèque', '', 'fr'), 'correct');
  assert.equal(word('le chat', 'le chien', '', 'fr'), 'wrong');
});

test('any one sense of a meaning is enough, but a denial is not', () => {
  assert.equal(meaning('water', 'water; river'), 'correct');
  assert.equal(meaning('It means to eat', 'to eat'), 'correct');
  assert.equal(meaning('Eat.', 'to eat; to have a meal'), 'correct');
  assert.equal(meaning('not water', 'water'), 'wrong');
  assert.equal(meaning('fire', 'water'), 'wrong');
  assert.equal(meaning('3', 'three'), 'correct');
  assert.equal(meaning('you', 'you (polite)'), 'correct');
  assert.equal(meaning('and', '(shows a completed action)'), 'wrong');
});

test('a lone word is compared with its own sound and with others', () => {
  setDataRoot(join(import.meta.dirname, '..'));
  const lang = (code: string) => ({ code, nativeCode: 'en' }) as Language;
  const fr = expectWord(lang('fr'), "l'eau");
  assert.ok(fr.want.includes('eau') && fr.want.includes("l'eau"));
  assert.equal(fr.others.length, 14);
  assert.ok(!fr.others.includes('eau'));
  const zh = expectWord(lang('zh'), '她');
  assert.ok(zh.want.includes('她') && zh.want.includes('他'), 'one sound, several characters');
  assert.ok(!zh.others.some((o) => pinyin(o, { toneType: 'none' }) === 'ta'));
  assert.equal(expectWord(lang('xx'), 'word').others.length, 0);
});

test('sentences are judged as a whole', () => {
  assert.equal(checkSentence('他在銀行工作,每天坐地鐵上班', '他在银行工作，每天坐地铁上班。', 'zh').verdict, 'correct');
  assert.equal(checkSentence('Les enfants mangent des pommes', 'Les enfants mangent des pommes rouges.', 'fr').verdict, 'close');
  assert.equal(checkSentence('Bonjour', 'Les enfants mangent des pommes rouges.', 'fr').verdict, 'wrong');
});

test('readings that do not fit the characters are caught', () => {
  assert.ok(pinyinFits('银行', 'yín háng'));
  assert.ok(pinyinFits('银行', 'yínháng'));
  assert.ok(!pinyinFits('水', 'shuí'));
  assert.ok(pinyinFits('妈妈', 'māma'));
  assert.ok(pinyinFits('一个', 'yí gè'));
  assert.ok(pinyinFits('不是', 'bú shì'));
  assert.ok(pinyinFits('这儿', 'zhèr'));
  assert.ok(pinyinFits('你好，我是老师。', 'Nǐ hǎo, wǒ shì lǎoshī.'));
  assert.ok(!pinyinFits('你好', 'nǐ'));
});

test('the voice is given the right tones', () => {
  assert.equal(mandarinPhonemes('你好'), 'ㄋㄧ2ㄏㄠ3');
  assert.equal(mandarinPhonemes('不是'), 'ㄅㄨ2ㄕ十4');
  assert.equal(mandarinPhonemes('女'), 'ㄋㄩ3');
  assert.equal(mandarinPhonemes('长', 'zhǎng'), 'ㄓㄤ3');
  assert.equal(mandarinPhonemes('长', 'cháng'), 'ㄔㄤ2');
  assert.equal(mandarinPhonemes('ABC'), null);
  assert.equal(chineseNumber('10203'), '一万零二百零三');
  assert.equal(chineseNumber('110'), '一百一十');
  assert.equal(chineseNumber('12'), '十二');
});

test('the right sounds count in a neighbouring script', () => {
  assert.equal(checkSentence('Danas je lep dan.', 'Данас је леп дан.', 'sr').verdict, 'correct');
  assert.equal(checkWord('ljubav', 'љубав', '', 'sr').verdict, 'correct');
  assert.equal(checkSentence('नमस्कारं', 'నమస్కారం', 'te').verdict, 'correct');
  assert.equal(checkWord('पानी', 'पानी', '', 'hi').verdict, 'correct');
  assert.equal(checkWord('नमक', 'పాలు', '', 'te').verdict, 'wrong');
});
