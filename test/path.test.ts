import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buy, pay, streak, wallet } from '../src/core/game.ts';
import { keyOf } from '../src/core/lists.ts';
import { missed } from '../src/core/words.ts';
import type { TestAnswer } from '../src/core/types.ts';
import { app } from './helpers.ts';

test('lessons unlock in order, with a checkpoint after five', async () => {
  const { call } = app();
  const { id } = await call('POST', '/api/languages', { code: 'zh', nativeCode: 'en' });
  let p = await call('GET', `/api/languages/${id}/path`);
  assert.deepEqual(p.units[0].lessons.map((l: any) => l.state), ['open', 'locked', 'locked', 'locked', 'locked']);
  await assert.rejects(call('POST', `/api/languages/${id}/lesson`, { number: 2 }), /before this one/);
  for (let n = 1; n <= 5; n++) {
    const { words } = await call('POST', `/api/languages/${id}/lesson`, { number: n });
    assert.equal(words.length, 8);
    assert.equal((await call('POST', `/api/languages/${id}/lesson/done`, { words: words.map((w: any) => w.id) })).coins, 20);
  }
  p = await call('GET', `/api/languages/${id}/path`);
  assert.equal(p.units[0].checkpoint, 'open');
  assert.equal(p.units[1].lessons[0].state, 'locked');
  const { words } = await call('POST', `/api/languages/${id}/checkpoint`, { number: 1 });
  const fail = await call('POST', `/api/languages/${id}/checkpoint/done`, { number: 1, results: words.map((w: any, i: number) => ({ id: w.id, correct: i % 2 === 0 })) });
  assert.equal(fail.passed, false);
  const pass = await call('POST', `/api/languages/${id}/checkpoint/done`, { number: 1, results: words.map((w: any) => ({ id: w.id, correct: true })) });
  assert.deepEqual([pass.passed, pass.coins], [true, 60]);
  p = await call('GET', `/api/languages/${id}/path`);
  assert.equal(p.units[1].lessons[0].state, 'open');
});

test('new words in a unit that was passed do not close the units after it', async () => {
  const { call, db } = app();
  const { id } = await call('POST', '/api/languages', { code: 'fr', nativeCode: 'en' });
  for (let n = 1; n <= 5; n++) {
    const { words } = await call('POST', `/api/languages/${id}/lesson`, { number: n });
    await call('POST', `/api/languages/${id}/lesson/done`, { words: words.map((w: any) => w.id) });
  }
  const { words } = await call('POST', `/api/languages/${id}/checkpoint`, { number: 1 });
  await call('POST', `/api/languages/${id}/checkpoint/done`, { number: 1, results: words.map((w: any) => ({ id: w.id, correct: true })) });
  // As after an update of the word list: the learner never met this word, though its unit is behind them.
  db.run("DELETE FROM words WHERE lang_id = ? AND term = 'merci'", id);
  const { units, current } = await call('GET', `/api/languages/${id}/path`);
  assert.deepEqual([current, units[0].lessons[0].state, units[1].lessons[0].state], [2, 'open', 'open']);
});

const LEVELS = { zh: 7, fr: 5 };

/** Takes the whole test as someone at a level would, except for the answers that `slip` picks. */
async function takeTest(call: any, id: number, level: number, slip: (n: number, kind: string) => boolean = () => false) {
  const answers: TestAnswer[] = [];
  const stages: string[] = [];
  for (;;) {
    const next = await call('POST', `/api/languages/${id}/placement`, { answers });
    if (!next.item) return { band: next.band as number, answers, stages };
    const { kind, band, id: own, choices, answer, meaning } = next.item;
    if (choices.length) {
      assert.equal(new Set(choices).size, 4, own);
      assert.equal(choices[answer], meaning);
    }
    assert.ok(!answers.some((a) => a.id === own), 'nothing is asked twice');
    if (stages.at(-1) !== next.stage) stages.push(next.stage);
    answers.push({ kind, band, id: own, meaning, result: (band <= level) !== slip(answers.length, kind) ? 'right' : 'wrong' });
    assert.ok(answers.length < 40);
  }
}

test('the level test goes from words to speaking, understanding and writing, and finds the level', async () => {
  const { call } = app();
  await call('PUT', '/api/settings', { stockLimit: '0' });
  for (const code of ['zh', 'fr'] as const) {
    const { id } = await call('POST', '/api/languages', { code, nativeCode: 'en' });
    for (let level = -1; level < LEVELS[code]; level++) {
      const { band, stages, answers } = await takeTest(call, id, level);
      assert.equal(band, level, `${code} at ${level}`);
      assert.deepEqual(stages, level < 0 ? ['words'] : ['words', 'speaking', 'understanding', 'writing']);
      assert.ok(answers.length <= 28, `${answers.length} questions`);
    }
  }
});

test('one slip never drops a learner more than a level, wherever it happens', async () => {
  const { call } = app();
  await call('PUT', '/api/settings', { stockLimit: '0' });
  const { id } = await call('POST', '/api/languages', { code: 'fr', nativeCode: 'en' });
  for (let at = 0; at < 20; at++) {
    const { band } = await takeTest(call, id, 4, (n) => n === at);
    assert.ok(band >= 3, `slip at question ${at} gave ${band}`);
  }
  // Someone who speaks it well, but whose voice is never understood by the app.
  const { band } = await takeTest(call, id, 4, (_, kind) => kind === 'say');
  assert.ok(band >= 3, `gave ${band}`);
});

test('a word missed in the test comes back as a card, and the path still starts at the level', async () => {
  const { call } = app();
  await call('PUT', '/api/settings', { stockLimit: '0' });
  const { id } = await call('POST', '/api/languages', { code: 'fr', nativeCode: 'en' });
  const at = `/api/languages/${id}`;
  const { answers } = await takeTest(call, id, 3, (n) => n === 0);
  const slip = answers[0];
  assert.equal(slip.result, 'wrong');
  const { band, level } = await call('POST', `${at}/placement/done`, { answers });
  assert.equal(band, 3);
  assert.equal(level.label, 'B2');
  const { units, current } = await call('GET', `${at}/path`);
  const own = units.find((u: any) => u.number === current);
  // The unit where two levels meet is named after the lower one.
  assert.ok(['B2', 'C1'].includes(own.band) && units.at(-1).band === 'C1', own.band);
  assert.equal(own.lessons.find((l: any) => l.state !== 'done').state, 'open');
  const { words } = await call('GET', `${at}/words?q=${encodeURIComponent(slip.id)}`);
  const word = words.find((w: any) => keyOf(w.term, 'fr') === keyOf(slip.id, 'fr'));
  assert.deepEqual([word.assumed, word.suspended], [false, false]);
  // The first units describe their words in more detail than the test.
  assert.ok(word.meaning);
});

test('the words of the app come as cards when a level starts the path after their unit', async () => {
  const { call } = app();
  await call('PUT', '/api/settings', { stockLimit: '0' });
  const { id } = await call('POST', '/api/languages', { code: 'zh', nativeCode: 'en' });
  const at = `/api/languages/${id}`;
  await call('POST', `${at}/lesson`, { number: 1 });
  await call('POST', `${at}/level`, { band: 0 });
  assert.ok((await call('GET', `${at}/path`)).current > 2);
  const { words } = await call('GET', `${at}/words?q=${encodeURIComponent('跳过')}`);
  assert.deepEqual([words[0].assumed, words[0].suspended, words[0].stage], [false, false, 'unknown']);
  assert.equal((await call('GET', `${at}/next`)).intro, true);
});

test('a word the learner knows is not asked again until it was missed twice', async () => {
  const { call, db } = app();
  await call('PUT', '/api/settings', { stockLimit: '0' });
  const { id } = await call('POST', '/api/languages', { code: 'zh', nativeCode: 'en' });
  const at = `/api/languages/${id}`;
  const { words } = await call('POST', `${at}/lesson`, { number: 1 });
  await call('POST', `${at}/lesson/done`, { words: words.map((w: any) => w.id) });
  const [own] = words;
  await call('POST', `/api/words/${own.id}/review`, { side: 'written', rating: 3 });
  await call('POST', '/api/words/bulk', { ids: [own.id], action: 'known' });
  const get = () => call('GET', `${at}/words?q=${encodeURIComponent(own.term)}`).then((r: any) => r.words.find((w: any) => w.id === own.id));
  assert.deepEqual([(await get()).claimed, (await get()).stage], [true, 'known']);
  const seen = new Set<number>();
  for (let i = 0; i < 30; i++) {
    const card = await call('GET', `${at}/next`);
    if (card.done) break;
    seen.add(card.word.id);
    await call('POST', `/api/words/${card.word.id}/review`, { side: card.prompt, rating: 4 });
  }
  assert.ok(seen.size && !seen.has(own.id));
  // Knowing words does not skip the checkpoint, and choosing a level does not undo it.
  assert.equal((await call('GET', `${at}/path`)).current, 1);
  missed(db, own.id);
  assert.equal((await get()).claimed, true, 'one miss can be a slip');
  missed(db, own.id);
  const back = await get();
  assert.deepEqual([back.claimed, back.assumed, back.stage], [false, false, 'learning']);
});

test('coins, shop and streak', () => {
  const { db } = app();
  const DAY = 86_400_000;
  const now = new Date(2026, 5, 10, 12).getTime();
  for (let i = 0; i < 8; i++) pay(db, 1, 'checkpoint', now - 4 * DAY);
  pay(db, 1, 'card', now - 3 * DAY);
  pay(db, 1, 'card', now - DAY * 2);
  assert.equal(streak(db, now).days, 0);
  assert.throws(() => buy(db, 'nothing', now), /not in the shop/);
  buy(db, 'freeze', now - 4 * DAY);
  buy(db, 'theme:moss', now - 4 * DAY);
  assert.equal(wallet(db).theme, 'theme:moss');
  assert.deepEqual(streak(db, now), { days: 4, today: false });
  assert.equal(wallet(db).freezes, 0);
  for (let i = 0; i < 50; i++) pay(db, 1, 'talk', now);
  assert.equal(db.get("SELECT SUM(amount) AS n FROM coins WHERE reason = 'talk'")!.n, 40);
});
