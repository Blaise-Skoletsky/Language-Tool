import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { settled } from '../src/core/stock.ts';
import { app, fakeTool } from './helpers.ts';

const AI = `
const fs = require('fs');
fs.appendFileSync(__dirname + '/asked.txt', input + '\\n=====\\n');
const n = fs.readFileSync(__dirname + '/asked.txt', 'utf8').split('=====').length;
const reply = /writing exercise/.test(input) ? { questions: [1, 2, 3, 4].map((i) => ({ question: '你喜欢喝什么' + n + i + '？', reading: '', translation: 'What do you like to drink?' })) }
  : /written answer/.test(input) ? { written: '我喜欢喝茶。', fits: true, praise: 'Clear.', corrected: '我很喜欢喝茶。', fixes: [{ wrong: '我喜欢', right: '我很喜欢', why: 'w' }, { wrong: 'x', right: 'x', why: '' }], usedCorrectly: ['茶'], usedWrongly: [] }
  : /more natural way/.test(input) ? { better: '我每天都喝茶。', betterMeaning: 'I drink tea every day.' }
  : {};
console.log(JSON.stringify({ type: 'result', is_error: false, structured_output: reply }));`;

test('writing opens with enough words, asks, corrects pinyin and grows', async () => {
  const { call, db, dir } = app();
  await call('PUT', '/api/settings', { provider: 'claude', claudePath: fakeTool(dir, 'claude', AI), stockLimit: '0' });
  const { id } = await call('POST', '/api/languages', { code: 'zh', nativeCode: 'en' });
  const at = `/api/languages/${id}`;
  assert.equal((await call('GET', `${at}/home`)).writing, false);
  await call('POST', `${at}/level`, { band: 0 });
  assert.equal((await call('GET', `${at}/home`)).writing, true);
  const made = await call('POST', `${at}/writing`);
  assert.equal(made.next.length, 4);
  assert.equal(made.goal, 2);
  assert.match(made.next[0].reading, /^nǐ xǐhuan/);

  // Typed without tones, and a word that was started earlier earns credit for its written side.
  const { ids } = await call('POST', `${at}/words`, { words: [{ term: '茶', meaning: 'tea' }] });
  db.run('UPDATE words SET assumed = 0, started = 1 WHERE id = ?', ids[0]);
  db.run("UPDATE skills SET reps = 2, state = 2, stability = 5, difficulty = 5, last_review = 1, due = 1 WHERE word_id = ? AND side = 'written'", ids[0]);
  const { writing, coins } = await call('POST', `/api/writing/${made.next[0].id}`, { answer: 'wo xihuan he cha' });
  assert.equal(coins, 10);
  assert.equal(writing.feedback.written, '我喜欢喝茶。');
  assert.equal(writing.feedback.fixes.length, 1);
  assert.deepEqual(writing.feedback.used, ['茶']);
  assert.equal(writing.feedback.better, '');
  const better = await call('POST', `/api/writing/${writing.id}/better`);
  assert.equal(better.feedback.better, '我每天都喝茶。');
  assert.equal(better.feedback.corrected, '我很喜欢喝茶。');
  await assert.rejects(call('POST', `/api/writing/${made.next[1].id}/better`), /no longer there/);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM reviews WHERE mode = 'write'")!.n, 1);
  assert.match(readFileSync(join(dir, 'asked.txt'), 'utf8'), /may type pinyin, with or without tones/);
  await assert.rejects(call('POST', `/api/writing/${made.next[1].id}`, { answer: '  ' }), /Write something/);

  for (const w of made.next.slice(1)) await call('POST', `/api/writing/${w.id}`, { answer: 'wo xihuan he cha' });
  const after = await call('GET', `${at}/writing`);
  assert.equal(after.done.length, 4);
  assert.equal(after.goal, 3, 'four good answers make the next ones longer');
  await settled(db);
});

test('writing joins the path after the first two units', async () => {
  const { call } = app();
  const { id } = await call('POST', '/api/languages', { code: 'fr', nativeCode: 'en' });
  const { units } = await call('GET', `/api/languages/${id}/path`);
  assert.deepEqual(units.map((u: any) => u.steps.some((s: any) => s.kind === 'write')).slice(0, 3), [false, false, true]);
});
