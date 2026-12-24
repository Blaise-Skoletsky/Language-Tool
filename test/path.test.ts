import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buy, pay, streak, wallet } from '../src/core/game.ts';
import { placementResult } from '../src/core/placement.ts';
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

test('the placement test sets the level and moves the path', async () => {
  const { call } = app();
  for (const [code, label] of [['zh', 'HSK 2'], ['fr', 'A2']]) {
    const { id } = await call('POST', '/api/languages', { code, nativeCode: 'en' });
    const quiz = await call('POST', `/api/languages/${id}/placement`);
    assert.ok(quiz.length >= 40);
    for (const q of quiz) {
      assert.equal(q.choices.length, 4, q.term);
      assert.equal(new Set(q.choices).size, 4);
      assert.ok(q.answer >= 0);
    }
    const answers = quiz.map((q: any) => ({ term: q.term, band: q.band, correct: q.band < 2 }));
    const { level } = await call('POST', `/api/languages/${id}/placement/done`, { answers });
    assert.equal(level.label, label);
    const p = await call('GET', `/api/languages/${id}/path`);
    // Only the app's own words are still in the way. After them the path goes on at the level.
    const at = p.units.find((u: any) => u.number === p.current);
    assert.equal(at.topic, 'app');
    const open = p.units.flatMap((u: any) => u.lessons).filter((l: any) => l.state === 'open');
    assert.equal(open.length, 1);
  }
});

test('a lucky high answer does not skip levels', () => {
  const band = (b: number, right: number) => Array.from({ length: 8 }, (_, i) => ({ band: b, correct: i < right }));
  assert.equal(placementResult([...band(0, 2), ...band(1, 8)]), -1);
  assert.equal(placementResult([...band(0, 6), ...band(1, 5)]), 0);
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
