import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { usable } from '../src/core/grammar.ts';
import { checkTyped } from '../src/core/match.ts';
import { settled } from '../src/core/stock.ts';
import { inScript, toSimplified, toTraditional } from '../src/shared/hanzi.ts';
import { readWiktionary, tidy } from '../src/core/dictionary.ts';
import { app, fakeTool } from './helpers.ts';

/** Stands in for the AI and writes down what it was asked for. */
const AI = `
const kind = /Search the web/.test(input) ? 'web' : /separate texts|one text/.test(input) ? 'texts' : /grammar lesson/.test(input) ? 'grammar' : /listening exercise/.test(input) ? 'listening' : /example sentences/.test(input) ? 'examples' : /has just read/.test(input) ? 'questions' : 'words';
const log = __dirname + '/asked.txt';
const fs = require('fs');
const n = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\\n').length : 0;
fs.appendFileSync(log, kind + '\\n');
const q = { question: '谁喝茶？', choices: ['我', '你', '他'], answer: 0 };
const text = (i) => ({ title: '茶 ' + n + i, sentences: [{ text: '我喝茶。', translation: 'I drink tea.' }], glossary: [], questions: [q] });
const reply = {
  web: { texts: [] }, texts: { texts: [text(1), text(2), text(3)] }, questions: { questions: [q] },
  examples: { examples: [{ text: '我喝茶。', reading: '', translation: 'I drink tea.' }] },
  grammar: { title: '是', compare: 'c', points: ['p'], examples: [{ text: '我是学生。', reading: 'x', translation: 't', own: 'o' }], exercises: [1, 2].map((i) => ({ kind: 'gap', prompt: '我___学生' + i, translation: 't', choices: ['是', '很'], answer: '是', why: 'w' })) },
  listening: { sentences: '一二三四五六七八九十'.split('').concat('百千万两半零'.split('')).map((c, i) => ({ text: '我有' + c + '个杯子。', reading: '', translation: 'cups ' + n + i })) },
  words: { words: [] },
}[kind];
console.log(JSON.stringify({ type: 'result', is_error: false, structured_output: reply }));`;

async function ready(code = 'zh') {
  const a = app();
  await a.call('PUT', '/api/settings', { provider: 'claude', claudePath: fakeTool(a.dir, 'claude', AI) });
  const lang = await a.call('POST', '/api/languages', { code, nativeCode: 'en' });
  const at = `/api/languages/${lang.id}`;
  const asked = () => { try { return readFileSync(join(a.dir, 'asked.txt'), 'utf8').trim().split('\n'); } catch { return []; } };
  return { ...a, lang, at, asked };
}

test('lessons, sentences and texts are made ahead of time, saved, and not made twice', async () => {
  const { call, db, at, asked } = await ready();
  await call('POST', `${at}/prepare`);
  await settled(db);
  const first = asked();
  assert.ok(['listening', 'grammar', 'web', 'texts'].every((k) => first.includes(k)), first.join());
  assert.equal(first.filter((k) => k === 'web').length, 1);
  assert.ok((await call('GET', `${at}/texts`)).texts.length >= 5);
  assert.ok((await call('POST', `${at}/listen`)).length > 0);
  await call('POST', `${at}/prepare`);
  await settled(db);
  assert.deepEqual(asked(), first, 'everything was already there');
  // The lesson opens from what is saved.
  assert.equal((await call('POST', `${at}/grammar`, { unit: 1 })).title, '是');
  assert.deepEqual(asked(), first);
});

test('the daily limit stops the background work', async () => {
  const { call, db, at, asked } = await ready();
  await call('PUT', '/api/settings', { stockLimit: '2' });
  await call('POST', `${at}/prepare`);
  await settled(db);
  assert.equal(asked().length, 2);
  assert.deepEqual((await call('GET', '/api/state')).budget, { used: 2, limit: 2 });
  await call('PUT', '/api/settings', { stockLimit: '0' });
  await call('POST', `${at}/prepare`);
  await settled(db);
  assert.equal(asked().length, 2);
});

test('steps on the path open after their lesson, and can be skipped or done later', async () => {
  const { call, at } = await ready();
  await call('PUT', '/api/settings', { stockLimit: '0' });
  const steps = async () => (await call('GET', `${at}/path`)).units[0].steps;
  assert.ok((await steps()).every((s: any) => s.state === 'locked'));
  const lesson = await call('POST', `${at}/lesson`, { number: 1 });
  await call('POST', `${at}/lesson/done`, { words: lesson.words.map((w: any) => w.id) });
  assert.ok((await steps()).some((s: any) => s.state === 'open'));
  await call('POST', `${at}/step`, { unit: 1, kind: 'draw', state: 'skipped' });
  assert.equal((await steps()).find((s: any) => s.kind === 'draw').state, 'skipped');
  await call('POST', `${at}/step`, { unit: 1, kind: 'draw', state: 'done' });
  await call('POST', `${at}/step`, { unit: 1, kind: 'draw', state: 'skipped' });
  assert.equal((await steps()).find((s: any) => s.kind === 'draw').state, 'done');
});

test('progress goes only after the exact phrase, and other languages keep theirs', async () => {
  const { call, at, lang } = await ready('fr');
  const zh = await call('POST', '/api/languages', { code: 'zh', nativeCode: 'en' });
  await call('PUT', '/api/settings', { stockLimit: '0' });
  for (const l of [lang, zh]) await call('POST', `/api/languages/${l.id}/words`, { words: [{ term: l === zh ? '茶' : 'thé', meaning: 'tea' }], known: true, deck: 'Mine' });
  const known = async (id: number) => (await call('GET', `/api/languages/${id}/home`)).counts.known;
  await assert.rejects(call('DELETE', at, {}), /Type/);
  await assert.rejects(call('POST', `${at}/restart`, { confirm: 'delete my French' }), /restart my French/);
  assert.equal(await known(lang.id), 1);
  await call('POST', `${at}/restart`, { confirm: 'restart my french' });
  assert.equal(await known(lang.id), 0);
  assert.equal(await known(zh.id), 1);
  assert.equal((await call('GET', `${at}/words`)).words.length, 1, 'the deck stays');
  await call('DELETE', at, { confirm: 'delete my French' });
  assert.deepEqual((await call('GET', '/api/state')).languages.map((l: any) => l.id), [zh.id]);
});

test('typed answers need no accents, but wrong tones are pointed out', () => {
  assert.equal(checkTyped('ni hao', '你好', 'nǐ hǎo', 'zh', false).verdict, 'correct');
  assert.equal(checkTyped('nihao', '你好', 'nǐ hǎo', 'zh', false).verdict, 'correct');
  assert.equal(checkTyped('ni3hao3', '你好', 'nǐ hǎo', 'zh', false).verdict, 'correct');
  assert.equal(checkTyped('nv', '女', 'nǚ', 'zh', false).verdict, 'correct');
  assert.equal(checkTyped('ní hào', '你好', 'nǐ hǎo', 'zh', false).verdict, 'close');
  assert.equal(checkTyped('zaijian', '你好', 'nǐ hǎo', 'zh', false).verdict, 'wrong');
  assert.equal(checkTyped('elephant', 'éléphant', '', 'fr', false).verdict, 'correct');
});

test('both kinds of Chinese characters are the same word', async () => {
  assert.equal(toTraditional('头发和发现'), '頭髮和發現');
  assert.equal(toSimplified('漢語'), '汉语');
  assert.equal(inScript('显著', 'traditional'), '顯著');
  const { call, at } = await ready();
  await call('POST', `${at}/words`, { words: [{ term: '漢語', meaning: 'Chinese' }, { term: '汉语', meaning: 'Chinese' }] });
  const { words } = await call('GET', `${at}/words`);
  assert.deepEqual(words.map((w: any) => w.term), ['汉语']);
  assert.equal((await call('PUT', at, { script: 'traditional' })).script, 'traditional');
  assert.equal((await call('GET', `${at}/draw?text=${encodeURIComponent('汉')}`))[0].char, '漢');
});

test('the Chinese dictionary is searched by characters, pinyin and English', async () => {
  const { call, at, asked } = await ready();
  await call('PUT', '/api/settings', { stockLimit: '0' });
  const find = async (q: string) => (await call('GET', `${at}/dictionary?q=${encodeURIComponent(q)}`)).map((e: any) => e.term);
  assert.equal((await find('謝謝'))[0], '谢谢');
  assert.ok((await find('cha')).slice(0, 2).includes('茶'));
  assert.ok((await find('tea')).slice(0, 5).includes('茶'));
  assert.equal(tidy('tea; CL:杯[bei1],壺|壶[hu2]'), 'tea; measure word 杯 bēi, 壶 hú');
  await call('POST', `${at}/dictionary/examples`, { term: '茶', meaning: 'tea' });
  assert.ok((await call('GET', `${at}/dictionary/examples?term=${encodeURIComponent('茶')}`)).some((e: any) => e.source === 'AI'), 'examples are kept');
  assert.equal(asked().length, 1);
});

test('looks are free, and shop colours have to be bought', async () => {
  const { call } = await ready();
  await call('PUT', '/api/settings', { theme: 'look:lantern' });
  assert.equal((await call('GET', '/api/state')).settings.theme, 'look:lantern');
  await assert.rejects(call('PUT', '/api/settings', { theme: 'theme:moss' }), /shop/);
});

test('Wiktionary replies are read as plain text', () => {
  assert.deepEqual(readWiktionary({ fr: [{ partOfSpeech: 'Noun', definitions: [{ definition: '<a href="x">dog</a> &amp; hound' }, { definition: '' }] }], en: [] }, 'fr'), [{ part: 'Noun', meanings: ['dog & hound'] }]);
  assert.deepEqual(readWiktionary({ en: [] }, 'fr'), []);
});

test('drawing scores decide when a character comes back', async () => {
  const { call, at, db } = await ready();
  const [item] = await call('GET', `${at}/draw?text=${encodeURIComponent('水')}`);
  assert.ok(item.fresh);
  assert.ok((await call('GET', `/api/strokes?char=${encodeURIComponent('水')}`)).strokes.length === 4);
  await call('POST', `${at}/draw`, { char: '水', score: 90 });
  assert.equal((await call('GET', `${at}/draw?text=${encodeURIComponent('水')}`))[0].fresh, false);
  assert.ok(db.get("SELECT due FROM drawings WHERE char = '水'")!.due > Date.now());
  await call('POST', `${at}/draw`, { char: '水', score: 40 });
  assert.ok(db.get("SELECT due FROM drawings WHERE char = '水'")!.due <= Date.now());
});

test('exercises that cannot be answered are left out', () => {
  const gap = { kind: 'gap' as const, prompt: 'Je ___ là.', translation: '', choices: ['suis', 'es'], answer: 'suis', why: '' };
  assert.ok(usable(gap));
  assert.ok(!usable({ ...gap, answer: 'est' }));
  assert.ok(!usable({ ...gap, prompt: 'Je suis là.' }));
  const order = { ...gap, kind: 'order' as const, choices: ['là', 'Je', 'suis'], answer: 'Je suis là.' };
  assert.ok(usable(order));
  assert.ok(!usable({ ...order, choices: ['là', 'Je', 'es'] }));
});
