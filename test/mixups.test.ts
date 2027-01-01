import assert from 'node:assert/strict';
import { test } from 'node:test';
import { finishLookalikes, lookalikes, mixedUpWith, waitingPairs } from '../src/core/mixups.ts';
import { differs, soundsSame } from '../src/shared/apart.ts';
import { app } from './helpers.ts';

const DAY = 86_400_000;
const ZH = [['买', 'mǎi', 'to buy'], ['卖', 'mài', 'to sell'], ['他', 'tā', 'he; him'], ['她', 'tā', 'she; her'], ['昨天', 'zuótiān', 'yesterday'], ['明天', 'míngtiān', 'tomorrow'], ['猫', 'māo', 'cat'], ['水', 'shuǐ', 'water']];
const FR = [['dessus', '', 'on top'], ['dessous', '', 'underneath'], ['mère', '', 'mother'], ['mer', '', 'sea'], ['pain', '', 'bread']];

async function learner(code: string, list: string[][]) {
  const a = app();
  const lang = await a.call('POST', '/api/languages', { code, nativeCode: 'en' });
  const { ids } = await a.call('POST', `/api/languages/${lang.id}/words`, { words: list.map(([term, reading, meaning]) => ({ term, reading, meaning })) });
  a.db.run("UPDATE words SET started = 1, stage = 'learning' WHERE lang_id = ?", lang.id);
  const id = (term: string) => ids[list.findIndex((w) => w[0] === term)] as number;
  const pairs = (now = Date.now()) => lookalikes(a.db, lang.id, 5, now).map((p) => [p.a.term, p.b.term].sort().join('/')).sort();
  return { ...a, lang, id, pairs };
}

test('words that are alike count as mixed up at once, and others only the second time', async () => {
  const { call, id, pairs, lang } = await learner('zh', ZH);
  const wrong = (asked: string, term: string) => call('POST', `/api/words/${id(asked)}/mixup`, { term });
  assert.deepEqual(pairs(), []);
  await wrong('买', '卖');
  await wrong('昨天', '明天');
  await wrong('猫', '水');
  assert.deepEqual(pairs(), ['买/卖', '明天/昨天'].sort());
  await wrong('水', '猫');
  assert.equal(pairs().length, 3, 'either way round is the same pair');
  await wrong('猫', '飞机');
  await wrong('猫', '猫');
  assert.equal((await call('GET', `/api/languages/${lang.id}/home`)).mixups.count, 3);
});

test('a pair waits until both words were met, and stops when the learner knows one', async () => {
  const { call, db, id, pairs } = await learner('zh', ZH);
  await call('POST', `/api/words/${id('买')}/mixup`, { term: '卖' });
  db.run("UPDATE words SET stage = 'unknown' WHERE id = ?", id('卖'));
  assert.deepEqual(pairs(), []);
  db.run("UPDATE words SET stage = 'learning' WHERE id = ?", id('卖'));
  assert.equal(pairs().length, 1);
  await call('POST', '/api/words/bulk', { ids: [id('买')], action: 'known' });
  assert.deepEqual(pairs(), []);
});

test('every round asks for both words, and never by ear when they sound the same', async () => {
  for (const [code, list, apart, same] of [['zh', ZH, ['买', '卖'], ['他', '她']], ['fr', FR, ['dessus', 'dessous'], ['mère', 'mer']]] as const) {
    const { db, id, lang } = await learner(code, list as string[][]);
    for (const [x, y] of [apart, same]) assert.ok(mixedUpWith(db, id(x), y), `${x} ${y}`);
    for (let i = 0; i < 40; i++) {
      for (const p of lookalikes(db, lang.id)) {
        assert.equal(p.asks.length, 4);
        assert.equal(new Set(p.asks.map((a) => a.word)).size, 2);
        assert.equal(p.asks.some((a) => a.kind === 'hear'), (apart as readonly string[]).includes(p.a.term), p.a.term);
      }
    }
  }
});

test('a pair is done after three clean rounds on different days, and a slip starts it over', async () => {
  const { db, id, lang, pairs } = await learner('fr', FR);
  let now = Date.now();
  mixedUpWith(db, id('dessus'), 'dessous', now);
  const round = (clean: boolean) => finishLookalikes(db, lang.id, [{ a: id('dessous'), b: id('dessus'), clean }], now);
  assert.equal(round(true).coins, 5);
  assert.deepEqual(pairs(now), []);
  assert.equal(pairs((now += 2 * DAY)).length, 1);
  round(false);
  assert.deepEqual(pairs(now), []);
  assert.equal(pairs((now += DAY)).length, 1);
  for (const wait of [2, 7]) {
    round(true);
    assert.deepEqual(pairs(now + (wait - 1) * DAY), []);
    assert.equal(pairs((now += wait * DAY)).length, 1);
  }
  round(true);
  assert.equal(waitingPairs(db, lang.id, now + 400 * DAY).count, 0);
  assert.equal(round(true).coins, 0, 'nothing is paid for a pair that is gone');
});

test('a wrong answer on a card that belongs to a similar word is noted, and can be taken back', async () => {
  const { call, id, pairs } = await learner('zh', ZH);
  const check = (term: string, heard: string, side: string, typed = false) => call('POST', `/api/words/${id(term)}/check`, { heard, side, typed });
  const a = await check('买', 'to sell', 'meaning');
  assert.notEqual(a.verdict, 'correct');
  assert.equal(a.other, id('卖'));
  assert.equal(a.note, '卖 (mài) means “to sell”.');
  assert.deepEqual(pairs(), ['买/卖']);
  await call('POST', `/api/words/${id('买')}/mixup`, { undo: a.other });
  assert.deepEqual(pairs(), []);
  assert.equal((await check('昨天', 'mingtian', 'word', true)).other, id('明天'));
  assert.equal((await check('昨天', '明天', 'word')).other, undefined, 'speech recognition mishears single words too often');
  assert.equal((await check('猫', 'water', 'meaning')).other, undefined, 'not a word like it');
  assert.equal((await check('昨天', 'yesterday', 'meaning')).verdict, 'correct');
  assert.deepEqual(pairs(), ['昨天/明天'].map((p) => p.split('/').sort().join('/')));
});

test('starting over and deleting a word take its pairs along', async () => {
  const { call, db, id, lang } = await learner('zh', ZH);
  await call('POST', `/api/words/${id('买')}/mixup`, { term: '卖' });
  await call('POST', `/api/words/${id('昨天')}/mixup`, { term: '明天' });
  await call('POST', '/api/words/bulk', { ids: [id('昨天')], action: 'delete' });
  assert.equal(db.get('SELECT COUNT(*) AS n FROM mixups')!.n, 1);
  await call('POST', `/api/languages/${lang.id}/restart`, { confirm: 'restart my Chinese' });
  assert.equal(db.get('SELECT COUNT(*) AS n FROM mixups')!.n, 0);
});

test('the difference between two words, by eye and by ear', () => {
  const marked = (a: string, b: string) => differs(a, b).map((m, i) => [...(i ? b : a)].filter((_, j) => m[j]).join(''));
  assert.deepEqual(marked('dessus', 'dessous'), ['', 'o']);
  assert.deepEqual(marked('昨天', '明天'), ['昨', '明']);
  assert.deepEqual(marked('mǎi', 'mài'), ['ǎ', 'à']);
  const same = (a: string, b: string, code = 'fr') => soundsSame({ term: a, reading: '' }, { term: b, reading: '' }, code);
  for (const [a, b] of [['mère', 'mer'], ['sans', 'cent'], ['dans', 'dent'], ['faire', 'fer'], ['sang', 'sans'], ['vingt', 'vin'], ['ou', 'où'], ['et', 'est'], ['tuer', 'tué']]) assert.ok(same(a, b), `${a} ${b}`);
  for (const [a, b] of [['dessus', 'dessous'], ['droit', 'droite'], ['chasse', 'casse'], ['cher', 'chez'], ['poisson', 'poison'], ['rue', 'roue'], ['vent', 'vin']]) assert.ok(!same(a, b), `${a} ${b}`);
  const zh = (a: string, b: string) => soundsSame({ term: 'x', reading: a }, { term: 'y', reading: b }, 'zh');
  assert.ok(zh('qǐmǎ', 'qímǎ'));
  assert.ok(zh('tā', 'tā'));
  assert.ok(!zh('mǎi', 'mài'));
  assert.ok(!zh('shuǐjiǎo', 'shuìjiào'));
});
