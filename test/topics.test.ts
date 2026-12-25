import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { groupByTopic } from '../src/core/lessons.ts';
import { wordList, type ListWord } from '../src/core/lists.ts';

const word = (term: string, topic: ListWord['topic']) => ({ term, topic }) as ListWord;

test('units gather words on a topic, and every word is taught once', () => {
  const words = Array.from({ length: 400 }, (_, i) => word(`w${i}`, i % 4 === 0 ? 'food' : i % 4 === 1 ? 'travel' : undefined));
  const units = groupByTopic(words, () => 40);
  assert.equal(units.length, 10);
  assert.deepEqual(units.flatMap((u) => u.words.map((w) => w.term)).sort(), words.map((w) => w.term).sort());
  assert.ok(units[0].topic);
  assert.ok(units[0].words.filter((w) => w.topic === units[0].topic).length >= 20);
  units.slice(1).forEach((u, i) => assert.ok(!u.topic || u.topic !== units[i].topic, 'a topic does not come twice in a row'));
  // Each lesson of a unit has some of its words.
  for (let i = 0; i < 40; i += 8) assert.ok(units[0].words.slice(i, i + 8).some((w) => w.topic === units[0].topic));
});

test('a unit without enough words on one topic is a mix', () => {
  const [unit] = groupByTopic(Array.from({ length: 40 }, (_, i) => word(`w${i}`, i < 3 ? 'food' : undefined)), () => 40);
  assert.equal(unit.topic, null);
});

test('a topic the last level ended with waits its turn', () => {
  const [unit] = groupByTopic(Array.from({ length: 40 }, (_, i) => word(`w${i}`, i < 20 ? 'food' : 'time')), () => 40, ['food']);
  assert.equal(unit.topic, 'time');
});

test('the topics file fits the word lists', () => {
  const topics = JSON.parse(readFileSync('data/topics.json', 'utf8')) as Record<string, string>;
  for (const code of readdirSync('data/lists').filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5))) {
    assert.ok(topics[code], `${code} has no topics`);
    assert.ok(wordList(code)!.words.some((w) => w.topic));
  }
  // The installer takes data files by pattern, so a new one can't be left out.
  const packed = readFileSync('electron-builder.yml', 'utf8');
  assert.ok(packed.includes('data/*.{json,txt}'));
  for (const f of readdirSync('data', { withFileTypes: true })) assert.ok(f.isDirectory() ? packed.includes(`data/${f.name}/**`) : /\.(json|txt)$/.test(f.name), f.name);
});
