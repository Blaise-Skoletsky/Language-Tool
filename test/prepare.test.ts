import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { sentencePlan } from '../src/core/draw.ts';
import { usable } from '../src/core/grammar.ts';
import { checkTyped } from '../src/core/match.ts';
import { settled } from '../src/core/stock.ts';
import { inScript, toSimplified, toTraditional } from '../src/shared/hanzi.ts';
import { readWiktionary, tidy } from '../src/core/dictionary.ts';
import { app, fakeTool } from './helpers.ts';

/** Stands in for the AI and writes down what it was asked for. */
const AI = `
const kind = /Search the web/.test(input) ? 'web' : /separate texts|one text/.test(input) ? 'texts' : /grammar lesson/.test(input) ? 'grammar' : /listening exercise/.test(input) ? 'listening' : /example sentences/.test(input) ? 'examples' : /has just read/.test(input) ? 'questions' : /spoken conversation/.test(input) ? 'talk' : 'words';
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
  talk: { reply: '你好！你叫什么？', reading: '', translation: 'Hello', hasMistake: false, corrected: '', note: '', usedCorrectly: [], usedWrongly: [], newWords: [] },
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

test('a unit is always finished, and the daily limit holds back only extras', async () => {
  const { call, db, at, asked } = await ready();
  await call('PUT', '/api/settings', { stockLimit: '0' });
  await call('POST', `${at}/prepare`);
  await settled(db);
  assert.equal(asked().length, 0, 'never means never');
  await call('PUT', '/api/settings', { stockLimit: '2' });
  await call('POST', `${at}/prepare`);
  await settled(db);
  assert.deepEqual(asked().sort(), ['grammar', 'listening', 'talk', 'texts', 'texts', 'web']);
  const { units, preparing } = await call('GET', `${at}/ready`);
  assert.equal(preparing, false);
  assert.equal(units.length, 1);
  assert.ok(units[0].parts.every((p: any) => p.written && !p.making), JSON.stringify(units));
  // Everything was read and heard, but the limit is used up.
  db.run('UPDATE texts SET opened = 1');
  await call('POST', `${at}/prepare`);
  await settled(db);
  assert.equal(asked().length, 6);
});

test('the next unit is made when three lessons are left, with its words waiting outside the cards', async () => {
  const { call, db, at, asked } = await ready();
  const finish = async (number: number) => {
    const { words } = await call('POST', `${at}/lesson`, { number });
    await call('POST', `${at}/lesson/done`, { words: words.map((w: any) => w.id) });
    await settled(db);
  };
  await finish(1);
  assert.equal((await call('GET', `${at}/ready`)).units.length, 1);
  assert.equal(asked().filter((k) => k === 'grammar').length, 1);
  assert.ok(asked().slice(0, 3).includes('grammar'), 'the grammar lesson is among the first things made');
  await finish(2);
  const { units } = await call('GET', `${at}/ready`);
  assert.deepEqual(units.map((u: any) => u.unit), [1, 2]);
  assert.equal(asked().filter((k) => k === 'grammar').length, 2);
  const counts = (await call('GET', `${at}/home`)).counts;
  assert.equal(counts.unknown, 0, 'words made ahead do not count yet');
  assert.equal(db.get("SELECT COUNT(*) AS n FROM words WHERE kind = 'word'")!.n, 80);

  // Sounds are listed until they are kept.
  const next = async () => (await call('GET', `${at}/ahead`)).find((s: any) => s.word);
  const first = await next();
  assert.ok(first.reading);
  await call('PUT', `/api/clip?lang=zh&verified=1&text=${encodeURIComponent(`${first.text} [${first.reading}]`)}`, new Uint8Array(100));
  assert.notEqual((await next()).text, first.text);

  // Choosing a level brings waiting words in as known.
  await call('POST', `${at}/level`, { band: 0 });
  assert.equal(db.get('SELECT COUNT(*) AS n FROM words WHERE assumed = 1 AND prepared = 1')!.n, 0);
});

test('each stop on the path says whether it is ready, and its sounds come in the order of the path', async () => {
  const { call, db, at } = await ready();
  const parts = async () => Object.fromEntries((await call('GET', `${at}/ready`)).units[0].parts.map((p: any) => [p.key, p]));
  const before = await parts();
  assert.equal(before['lesson 1'].written, false);
  assert.equal(before.grammar.written, false);
  await call('POST', `${at}/prepare`);
  await settled(db);
  const after = await parts();
  assert.deepEqual(Object.keys(after), ['lesson 1', 'draw', 'lesson 2', 'listen', 'lesson 3', 'grammar', 'lesson 4', 'read', 'lesson 5', 'talk']);
  for (const key of ['lesson 1', 'listen', 'grammar', 'read', 'talk']) assert.ok(after[key].written && after[key].of > 0 && after[key].sounds < after[key].of, key);

  const lesson = (await call('GET', `${at}/path`)).units[0].lessons[0].words;
  const ahead = await call('GET', `${at}/ahead`);
  assert.deepEqual(ahead.slice(0, 8).map((s: any) => s.text), lesson, 'the words of the first lesson are said first');
  // One of its sounds cannot be made. The lesson does not wait for that one.
  const own = ahead.slice(0, after['lesson 1'].of);
  await call('POST', `${at}/silent`, { texts: [own[0].text] });
  for (const s of own.slice(1)) await call('PUT', `/api/clip?lang=zh&verified=1&text=${encodeURIComponent(s.word ? `${s.text} [${s.reading}]` : s.text)}`, new Uint8Array(100));
  const full = (await parts())['lesson 1'];
  assert.equal(full.sounds, full.of);
  assert.ok(!(await call('GET', `${at}/ahead`)).some((s: any) => own.some((o: any) => o.text === s.text)));
});

test('the first question of a conversation waits, and is used once', async () => {
  const { call, db, at, asked } = await ready();
  await call('POST', `${at}/prepare`);
  await settled(db);
  const { title } = (await call('GET', `${at}/path`)).units[0];
  assert.deepEqual(await call('GET', `${at}/chats`), [], 'it is not listed before it is opened');
  const n = asked().length;
  const chat = await call('POST', `${at}/chats`, { topic: title });
  assert.equal(chat.turns.length, 1);
  assert.equal(asked().length, n, 'no wait for the AI');
  assert.equal((await call('GET', `${at}/chats`)).length, 1);
  assert.notEqual((await call('POST', `${at}/chats`, { topic: title })).id, chat.id);
  assert.equal(asked().length, n + 1);
});

test('after a level test the listening of the unit is still written', async () => {
  const { call, db, at, asked } = await ready('fr');
  await call('POST', `${at}/level`, { band: 2 });
  await settled(db);
  assert.ok(asked().includes('listening'), asked().join());
});

test('the roadmap says why nothing is being made', async () => {
  const { call, at } = await ready();
  await call('PUT', '/api/settings', { stockLimit: '0' });
  assert.match((await call('GET', `${at}/ready`)).problem, /turned off/);
});

test('a level or a language change starts on its unit at once, grammar first', async () => {
  const { call, db, at, asked } = await ready();
  await call('POST', `${at}/level`, { band: 1 });
  await settled(db);
  const { current, units } = await call('GET', `${at}/path`);
  assert.ok(current > 1);
  assert.ok(asked().slice(0, 3).includes('grammar'));
  // Every unit on the path whose grammar can be opened has it.
  const kept = db.all('SELECT unit FROM grammar').map((r) => r.unit);
  for (const u of units) if (u.steps.some((s: any) => s.kind === 'grammar' && s.state === 'open')) assert.ok(kept.includes(u.number), `unit ${u.number}`);
  assert.ok(kept.includes(current));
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
  assert.equal((await call('GET', `${at}/draw?text=${encodeURIComponent('汉')}`))[0].text, '漢');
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

test('Wiktionary replies are read as plain text', () => {
  assert.deepEqual(readWiktionary({ fr: [{ partOfSpeech: 'Noun', definitions: [{ definition: '<a href="x">dog</a> &amp; hound' }, { definition: '' }] }], en: [] }, 'fr'), [{ part: 'Noun', meanings: ['dog & hound'] }]);
  assert.deepEqual(readWiktionary({ en: [] }, 'fr'), []);
});

test('drawing scores decide when a character comes back', async () => {
  const { call, at, db } = await ready();
  const water = async () => (await call('GET', `${at}/draw?text=${encodeURIComponent('水')}`))[0].cells[0];
  const draw = (score: number) => call('POST', `${at}/draw`, { chars: [{ char: '水', score }] });
  const row = () => db.get("SELECT due, days FROM drawings WHERE char = '水'")!;
  assert.ok((await water()).fresh);
  assert.ok((await call('GET', `/api/strokes?char=${encodeURIComponent('水')}`)).strokes.length === 4);
  await draw(90);
  assert.equal((await water()).fresh, false);
  assert.ok(row().due > Date.now());
  const before = row();
  await draw(95);
  assert.deepEqual(row(), before, 'drawn again before it is due, it does not move further away');
  await draw(40);
  assert.ok(row().due <= Date.now());
});

test('a word is drawn whole, with one space for each character', async () => {
  const { call, at, db } = await ready();
  const text = async (t: string) => (await call('GET', `${at}/draw?text=${encodeURIComponent(t)}`)) as any[];
  const [start, ...more] = await text('开始');
  assert.equal(more.length, 0);
  assert.deepEqual([start.text, start.word.reading, start.cells.map((c: any) => c.char)], ['开始', 'kāi shǐ', ['开', '始']]);
  const [shirt] = await text('T恤。');
  assert.deepEqual([shirt.before, shirt.cells.map((c: any) => [c.char, c.after])], ['T', [['恤', '。']]]);
  assert.deepEqual((await text('妈妈'))[0].cells.map((c: any) => c.fresh), [true, false]);

  for (const i of await call('GET', `${at}/draw`)) assert.equal(i.cells.map((c: any) => c.char).join(''), i.text);

  // 开 is a word of its own here, and 始 is new. It was 开, then only the 始 of 开始.
  const id = Number(at.split('/').pop());
  for (const [n, term] of ['开', '开始', '水', '水果', '人'].entries()) db.run("INSERT INTO words (lang_id, term, key, stage, started, created) VALUES (?, ?, ?, 'learning', ?, 1)", id, term, term, n + 1);
  const words = async () => (await call('GET', `${at}/draw`)).map((i: any) => i.text);
  assert.deepEqual(await words(), ['开', '开始', '水', '水果']);
  await call('POST', `${at}/draw`, { chars: [...'开始水果人'].map((char) => ({ char, score: 90 })) });
  db.run("UPDATE drawings SET due = 1 WHERE char = '始'");
  assert.equal((await words())[0], '开始', 'a character comes back inside its word');
});

test('sentences to draw come with the level, from characters that are drawn well', async () => {
  const { call, at, db } = await ready();
  const id = Number(at.split('/').pop());
  const sentences = async () => (await call('GET', `${at}/draw`)).filter((i: any) => i.kind === 'sentence');
  await call('POST', `${at}/words`, { words: [{ term: '水', meaning: 'water' }] });
  db.run("UPDATE words SET stage = 'known', example = '我喝水。', example_reading = 'wǒ hē shuǐ.', example_meaning = 'I drink water.' WHERE term = '水'");
  await call('POST', `${at}/draw`, { chars: [...'我喝水'].map((char) => ({ char, score: 90 })) });
  assert.equal((await sentences()).length, 0, 'not at level 0');
  await call('POST', `${at}/level`, { band: 0 });
  const [s] = await sentences();
  assert.deepEqual([s.text, s.word.meaning, s.cells.length, s.cells[2].after], ['我喝水。', 'I drink water.', 3, '。']);
  db.run("UPDATE drawings SET last = 50 WHERE lang_id = ? AND char = '喝'", id);
  assert.equal((await sentences()).length, 0, 'not with a character that is still weak');
  assert.ok(sentencePlan(4).length > sentencePlan(1).length);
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
