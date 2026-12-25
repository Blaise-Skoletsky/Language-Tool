import assert from 'node:assert/strict';
import { test } from 'node:test';
import { creditUsed, dayStart, nextCard, review, start, undo } from '../src/core/scheduler.ts';
import { chooseLevel, currentLevel, getLanguage, getWord, missed } from '../src/core/words.ts';
import type { StudyCard } from '../src/core/types.ts';
import { app } from './helpers.ts';

const MIN = 60_000;
const DAY = 86_400_000;
const T0 = new Date(2026, 0, 5, 12).getTime();

async function withWord() {
  const a = app();
  const lang = await a.call('POST', '/api/languages', { code: 'zh', nativeCode: 'en' });
  const { ids } = await a.call('POST', `/api/languages/${lang.id}/words`, { words: [{ term: '狗', reading: 'gǒu', meaning: 'dog', emoji: '🐕' }] });
  return { ...a, lang, id: ids[0] as number };
}

test('a word has five sides, and is only known when every one is', async () => {
  const { db, id, lang } = await withWord();
  assert.deepEqual(getWord(db, id).sides.map((s) => s.side), ['written', 'reading', 'meaning', 'sound', 'picture']);
  let now = T0;
  const seen = new Set<string>();
  let previousDay = 0;
  let strongAlone = false;
  for (let i = 0; i < 400 && getWord(db, id).stage !== 'known'; i++) {
    const card = nextCard(db, lang.id, { now }) as StudyCard;
    if ('done' in card) {
      now += 6 * 3_600_000;
      continue;
    }
    if (card.intro) start(db, id, card.prompt, now);
    else {
      const side = getWord(db, id).sides.find((s) => s.side === card.prompt)!;
      if (side.stage !== 'unknown' && side.stage !== 'learning') {
        assert.notEqual(dayStart(now), previousDay, 'two sides were reviewed on one day');
        previousDay = dayStart(now);
      }
      review(db, id, card.prompt, 3, 'cards', now);
      seen.add(card.prompt);
      const w = getWord(db, id);
      if (w.sides.some((s) => s.stage === 'known') && w.stage !== 'known') strongAlone = true;
    }
    now += 11 * MIN;
  }
  assert.equal(seen.size, 5);
  assert.ok(strongAlone, 'one strong side must not make the word known');
  assert.equal(getWord(db, id).stage, 'known');
});

test('undo restores the card and closes a side it had opened', async () => {
  const { db, id, lang } = await withWord();
  start(db, id, 'written', T0);
  const before = db.all('SELECT * FROM skills ORDER BY id').map((s) => ({ ...s }));
  review(db, id, 'written', 4, 'cards', T0 + MIN);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM skills WHERE due > 0')!.n, 2);
  undo(db, lang.id, T0 + 2 * MIN);
  assert.deepEqual(db.all('SELECT * FROM skills ORDER BY id').map((s) => ({ ...s })), before);
  assert.throws(() => undo(db, lang.id, T0 + 2 * MIN), /nothing to undo/);
});

test('quiet study keeps the sides that must be spoken for later', async () => {
  const { db, id, lang } = await withWord();
  start(db, id, 'picture', T0);
  const card = nextCard(db, lang.id, { now: T0 + 5 * MIN, quiet: true }) as any;
  assert.ok(card.done);
  assert.equal(card.waiting, 1);
  assert.equal((nextCard(db, lang.id, { now: T0 + 5 * MIN }) as StudyCard).prompt, 'picture');
});

test('new words stop at the daily limit', async () => {
  const { db, call, lang } = await withWord();
  await call('POST', `/api/languages/${lang.id}/words`, { words: ['一', '二', '三', '四'].map((term) => ({ term })) });
  await call('PUT', `/api/languages/${lang.id}`, { newPerDay: 2 });
  let intros = 0;
  for (let i = 0; i < 10; i++) {
    const card = nextCard(db, lang.id, { now: T0 + i }) as StudyCard;
    if (!card.intro) break;
    start(db, card.word.id, card.prompt, T0 + i);
    intros++;
  }
  assert.equal(intros, 2);
});

test('talking credits a word at most once a day', async () => {
  const { db, id } = await withWord();
  assert.equal(creditUsed(db, id, 'meaning', 'talk', T0), false);
  start(db, id, 'meaning', T0);
  review(db, id, 'meaning', 4, 'cards', T0 + MIN);
  assert.equal(creditUsed(db, id, 'meaning', 'talk', T0 + 2 * MIN), false);
  assert.equal(creditUsed(db, id, 'meaning', 'talk', T0 + 3 * DAY), true);
  assert.equal(creditUsed(db, id, 'meaning', 'talk', T0 + 3 * DAY + MIN), false);
});

test('a chosen level sets what is known, and can be lowered again', async () => {
  const { db, id, lang: l } = await withWord();
  const lang = getLanguage(db, l.id);
  assert.equal(currentLevel(db, lang)!.label, 'Level 0');
  chooseLevel(db, lang, 1);
  assert.equal(currentLevel(db, lang)!.label, 'HSK 2');
  assert.equal(getWord(db, id).assumed, true);
  chooseLevel(db, lang, 0);
  assert.equal(currentLevel(db, lang)!.label, 'HSK 1');
  const known = db.get("SELECT id FROM words WHERE term = '朋友'")!.id;
  missed(db, known);
  assert.equal(getWord(db, known).stage, 'unknown');
  chooseLevel(db, lang, -1);
  assert.equal(currentLevel(db, lang)!.reached, -1);
});

test('French words count with or without their article', async () => {
  const { call } = app();
  const lang = await call('POST', '/api/languages', { code: 'fr', nativeCode: 'en' });
  await call('POST', `/api/languages/${lang.id}/words`, { words: [{ term: 'la maison', meaning: 'house' }], known: true });
  const { level } = await call('GET', `/api/languages/${lang.id}/home`);
  assert.equal(level.bands[0].known, 1);
  const [tokens] = await call('POST', `/api/languages/${lang.id}/tokens`, { texts: ["J'aime ma maison et l'eau."] });
  assert.deepEqual(tokens.filter((t: any) => t.word).map((t: any) => t.text), ["J'", 'aime', 'ma', 'maison', 'et', "l'", 'eau']);
  assert.equal(tokens.find((t: any) => t.text === 'maison').stage, 'known');
});

test('Chinese sentences are cut into listed words', async () => {
  const { call } = app();
  const lang = await call('POST', '/api/languages', { code: 'zh', nativeCode: 'en' });
  const [tokens] = await call('POST', `/api/languages/${lang.id}/tokens`, { texts: ['他是老师，我想去图书馆。'] });
  assert.deepEqual(tokens.filter((t: any) => t.word).map((t: any) => t.text), ['他', '是', '老师', '我', '想', '去', '图书馆']);
});

test('the first lessons need no AI', async () => {
  const { call } = app();
  for (const code of ['zh', 'fr']) {
    const lang = await call('POST', '/api/languages', { code, nativeCode: 'en' });
    const { words } = await call('POST', `/api/languages/${lang.id}/lesson`, { number: 1 });
    assert.equal(words.length, 8);
    for (const w of words) assert.ok(w.meaning && w.example && w.exampleMeaning, w.term);
  }
});
