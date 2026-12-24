import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { labelRows } from '../src/core/labels.ts';
import { keyOf, wordList } from '../src/core/lists.ts';
import { review } from '../src/core/scheduler.ts';
import { settled } from '../src/core/stock.ts';
import { TOPICS } from '../src/shared/topics.ts';
import { app, fakeTool, ROOT } from './helpers.ts';

const rows = labelRows(ROOT);

test('every label is complete and only needs words that the app can teach', () => {
  assert.equal(new Set(rows.map((r) => r[0])).size, rows.length, 'a label is there twice');
  const zh = new Set(wordList('zh')!.words.map((w) => w.term));
  const fr = new Set(wordList('fr')!.words.map((w) => keyOf(w.term, 'fr')));
  for (const [english, chinese, french, words, ...more] of rows) {
    assert.ok(words && !more.length, english);
    for (const text of [chinese, french]) assert.equal(text.includes('{n}'), english.includes('{n}'), english);
    for (const w of chinese.split(' ')) if (/\p{Script=Han}/u.test(w)) assert.ok(zh.has(w), `${english}: ${w}`);
    for (const w of words.split(',')) assert.ok(fr.has(keyOf(w, 'fr')), `${english}: ${w}`);
  }
});

test('all text marked for translation has a label', () => {
  const have = new Set(rows.map((r) => r[0]));
  const lost: string[] = [];
  for (const dir of ['src/ui', 'src/ui/pages']) {
    for (const f of readdirSync(join(ROOT, dir)).filter((f) => f.endsWith('.tsx'))) {
      const code = readFileSync(join(ROOT, dir, f), 'utf8');
      const marked = [...code.matchAll(/<T(?: n=\{[^}]*\})?>([^<]+)<\/T>/g)].flatMap(([, text]) => (text.startsWith('{') ? [...text.matchAll(/'([A-Z8{](?:[^'\\]|\\.)*)'/g)].map((m) => m[1]) : [text]));
      for (const text of [...marked, ...[...code.matchAll(/\bt\('((?:[^'\\]|\\.)*)'/g)].map((m) => m[1])]) if (!have.has(text)) lost.push(`${f}: ${text}`);
    }
  }
  assert.ok(have.has('Next: Write'));
  for (const t of Object.values(TOPICS)) if (!have.has(t.title)) lost.push(t.title);
  assert.deepEqual(lost, []);
});

test('the words of the app are taught in an early unit', async () => {
  const { call } = app();
  for (const [code, unit, word] of [['zh', 2, '开始'], ['fr', 3, 'commencer']] as const) {
    const { id } = await call('POST', '/api/languages', { code, nativeCode: 'en' });
    const { units } = await call('GET', `/api/languages/${id}/path`);
    const at = units.find((u: any) => u.number === unit);
    assert.equal(at.topic, 'app');
    assert.ok(at.lessons.flatMap((l: any) => l.words).includes(word));
  }
});

test('a label changes over only once the learner is good at every word in it', async () => {
  const { call, db } = app();
  const { id } = await call('POST', '/api/languages', { code: 'zh', nativeCode: 'en' });
  const labels = async () => (await call('GET', `/api/languages/${id}/home`)).labels;
  assert.deepEqual((await labels()).Start, ['开始', 'kāishǐ', false]);
  assert.deepEqual((await labels())['Lesson {n}'], ['第{n}课', 'dì {n} kè', false]);
  await call('POST', `/api/languages/${id}/level`, { band: 3 });
  assert.ok(Object.values(await labels()).every((l: any) => !l[2]), 'words that are only assumed do not count');
  await call('POST', `/api/languages/${id}/level`, { band: -1 });

  const { ids } = await call('POST', `/api/languages/${id}/words`, { words: [{ term: '开始', meaning: 'to start' }] });
  const DAY = 86_400_000;
  let now = Date.now() - 60 * DAY;
  const answer = (rating: 1 | 2 | 3 | 4) => review(db, ids[0], 'written', rating, 'cards', (now += 12 * DAY));
  answer(4);
  assert.equal((await labels()).Start[2], false, 'one easy answer is not enough');
  answer(3);
  answer(3);
  assert.equal((await labels()).Start[2], true);
  assert.equal((await labels()).Skip[2], false);
  answer(2);
  assert.equal((await labels()).Start[2], false, 'a word that got hard turns its labels back');
});

test('for other languages the AI translates the labels once, and their words become a deck', async () => {
  const { call, db, dir } = app();
  const AI = `
const reply = /labels of a language/.test(input) ? { labels: input.split('LABELS')[1].trim().split('\\n').map((l) => ({ number: Number(l.split('. ')[0]), text: 'x' + (l.includes('{n}') ? '{n}' : ''), reading: '', words: ['Karte'] })), core: [{ term: 'die Karte', reading: '', meaning: 'card', example: '', exampleMeaning: '' }] } : {};
require('fs').appendFileSync(__dirname + '/asked.txt', 'x');
console.log(JSON.stringify({ type: 'result', is_error: false, structured_output: reply }));`;
  await call('PUT', '/api/settings', { provider: 'claude', claudePath: fakeTool(dir, 'claude', AI), stockLimit: '2' });
  const { id } = await call('POST', '/api/languages', { code: 'de', nativeCode: 'en' });
  // The lesson comes before the labels, so it is out of the way here.
  const { writeLabels, needsLabels } = await import('../src/core/labels.ts');
  await writeLabels(db, ROOT, id);
  assert.ok(needsLabels(db, ROOT, id));
  while (needsLabels(db, ROOT, id)) await writeLabels(db, ROOT, id);
  await settled(db);
  const home = await call('GET', `/api/languages/${id}/home`);
  assert.equal(Object.keys(home.labels).length, rows.length);
  assert.deepEqual(home.labels.Start, ['x', '', false]);
  assert.equal(home.decks.find((d: any) => d.name === 'Words of this app').words, 1);
});

test('well-known words are explained in the language itself, once', async () => {
  const { call, db, dir } = app();
  const AI = `
const n = (input.match(/^\\d+\\. /gm) ?? []).length;
console.log(JSON.stringify({ type: 'result', is_error: false, structured_output: { words: Array.from({ length: n }, (_, i) => ({ number: i + 1, definition: i ? '很好的东西' : ' ' })) } }));`;
  await call('PUT', '/api/settings', { provider: 'claude', claudePath: fakeTool(dir, 'claude', AI), stockLimit: '0' });
  const { id } = await call('POST', '/api/languages', { code: 'zh', nativeCode: 'en' });
  const { needsDefinitions, writeDefinitions } = await import('../src/core/labels.ts');
  await call('POST', `/api/languages/${id}/level`, { band: 2 });
  assert.equal(needsDefinitions(db, id), false, 'words that were only assumed do not count');
  db.run("UPDATE words SET assumed = 0, started = 1, stage = 'known' WHERE id IN (SELECT id FROM words WHERE lang_id = ? LIMIT 12)", id);
  assert.equal(needsDefinitions(db, id), true);
  await writeDefinitions(db, id);
  assert.equal(needsDefinitions(db, id), false);
  const rows = db.all("SELECT id, definition FROM words WHERE definition <> ''");
  assert.equal(rows.filter((r) => r.definition === '很好的东西').length, 11);
  const word = await call('PUT', `/api/words/${rows.find((r) => r.definition !== '-')!.id}`, { meaning: 'something else' });
  assert.equal(word.definition, '', 'a new meaning needs a new definition');
});
