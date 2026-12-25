import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arrange, changed, sameMeaning, sentenceOptions, setAlikeRoot, wordOptions, type Entry } from '../src/core/options.ts';
import { app, ROOT } from './helpers.ts';

setAlikeRoot(ROOT);
const entry = (term: string, meaning: string, reading = ''): Entry => ({ term, meaning, reading, met: true });
const FRENCH = [
  ['hier', 'yesterday'], ['chien', 'dog'], ['manger', 'to eat'], ['rouge', 'red'], ['maison', 'house'], ['pain', 'bread'], ['courir', 'to run'], ['bleu', 'blue'],
  ['demain', 'tomorrow'], ['chat', 'cat'], ['boire', 'to drink'], ['lent', 'slow'], ['mère', 'mother; mum'], ['maman', 'mum'], ['père', 'father'], ['aujourd\'hui', 'today'],
].map(([t, m]) => entry(t, m));
const TIMES = ['today', 'tomorrow', 'last week', 'last month', 'last year', 'next week', 'this evening', 'the day after tomorrow', 'the day before yesterday', 'yesterday'];

test('answers get closer as a word gets stronger, but not always', () => {
  const likeIt = (strength: number) => {
    const counts = [0, 0, 0, 0];
    for (let i = 0; i < 600; i++) {
      const o = wordOptions(FRENCH[0], 'read', FRENCH, strength);
      assert.equal(o.length, 4);
      assert.equal(new Set(o.map((x) => x.meaning)).size, 4);
      assert.equal(o.filter((x) => x.term === 'hier').length, 1);
      counts[o.filter((x) => x.term !== 'hier' && TIMES.includes(x.meaning)).length]++;
    }
    return counts;
  };
  const [fresh, strong] = [likeIt(0), likeIt(3)];
  assert.ok(fresh[0] > strong[0] * 2, `${fresh} / ${strong}`);
  assert.ok(strong[3] > 100 && fresh[3] < 60, `${fresh} / ${strong}`);
  assert.ok(strong[0] > 20, `${strong}`);
});

test('the pattern of the answers does not give the right one away', () => {
  // Letters stand for sets of close answers. Guessing from the biggest group must not beat its size.
  const far = ['b1', 'b2', 'b3', 'b4', 'c1', 'c2', 'c3', 'c4', 'd1', 'e1', 'f1'];
  const close = (x: string) => [...'1234'].map((n) => x[0] + n).filter((y) => y !== x);
  for (const [sizes, share] of [[[3, 1], 0.75], [[2, 1, 1], 0.5]] as [number[], number][]) {
    let inGroup = 0;
    for (let i = 0; i < 4000; i++) if (arrange('a1', 2, close, far, (a, b) => a === b, sizes).some((x) => x[0] === 'a' && x !== 'a1')) inGroup++;
    assert.ok(Math.abs(inGroup / 4000 - share) < 0.05, `${sizes}: ${inGroup / 4000}`);
  }
});

test('a wrong answer is never also right', () => {
  assert.ok(sameMeaning('mother; mum', 'mum') && sameMeaning('big', 'large; great') && sameMeaning('wife', 'woman'));
  assert.ok(!sameMeaning('yesterday', 'today') && !sameMeaning('mother', 'father'));
  const zh = [entry('他', 'he; him', 'tā'), entry('她', 'she; her', 'tā'), entry('我', 'I; me', 'wǒ'), entry('你', 'you', 'nǐ'), entry('买', 'to buy', 'mǎi'), entry('卖', 'to sell', 'mài'), entry('水', 'water', 'shuǐ'), entry('谁', 'who', 'shuí')];
  let tones = 0;
  for (let i = 0; i < 300; i++) {
    assert.ok(!wordOptions(zh[0], 'hear', zh, 3).some((o) => /\b(she|her|it)\b/.test(o.meaning)), 'he and she sound the same');
    assert.ok(!wordOptions(FRENCH[12], 'read', FRENCH, 3).some((o) => o.meaning === 'mum'));
    assert.ok(wordOptions(zh[4], 'find', zh, 3).every((o) => o.term));
    if (wordOptions(zh[4], 'hear', zh, 3).some((o) => o.term === '卖')) tones++;
  }
  assert.ok(tones > 150, 'words that differ only in tone are offered together');
});

test('sentences differ in one thing', () => {
  assert.ok(changed('He is coming tomorrow.').some((s) => s === 'He is coming today.'));
  assert.ok(changed('I want an apple.').every((s) => !/\ba [aeiou]|\ban [^aeiou]/.test(s)));
  const pool = ['He is coming tomorrow.', 'My mother drinks tea.', 'The cat is black.', 'I have three books.', 'Where is the station?'];
  for (let i = 0; i < 100; i++) {
    const o = sentenceOptions(pool[0], pool, i % 3);
    assert.ok(o.length === 4 && new Set(o).size === 4 && o.includes(pool[0]));
  }
});

test('lessons, checkpoints and the level test come with their answers', async () => {
  const { call } = app();
  for (const code of ['zh', 'fr']) {
    const lang = await call('POST', '/api/languages', { code, native: 'en' });
    const lesson = await call('POST', `/api/languages/${lang.id}/lesson`, { number: 1 });
    for (const w of lesson.words) for (const ask of ['hear', 'read', 'find']) {
      const o = lesson.quizzes[w.id][ask];
      assert.equal(o.length, 4);
      assert.equal(o.filter((x: any) => x.term === w.term).length, 1);
    }
    const answers = [];
    for (let i = 0; i < 6; i++) {
      const { item: q } = await call('POST', `/api/languages/${lang.id}/placement`, { answers });
      answers.push({ kind: q.kind, id: q.id, band: q.band, result: i % 2 ? 'wrong' : 'right' });
      assert.ok(q.choices.length === 4 && new Set(q.choices).size === 4 && q.answer >= 0, JSON.stringify(q));
    }
  }
});
