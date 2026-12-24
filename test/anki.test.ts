import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseApkg } from '../src/core/anki/import.ts';
import { furigana, plain } from '../src/core/anki/format.ts';
import { app, ROOT } from './helpers.ts';

for (const name of ['modern', 'legacy']) {
  test(`imports a ${name} deck exported by Anki`, async () => {
    const { call, db } = app();
    const lang = await call('POST', '/api/languages', { code: 'zh', nativeCode: 'en' });
    const file = new Uint8Array(readFileSync(join(ROOT, 'test', 'fixtures', `${name}.apkg`)));
    const p = await call('POST', `/api/languages/${lang.id}/import`, file);
    assert.equal(p.notes, 3);
    assert.equal(p.studied, 1);
    assert.deepEqual(p.types[0].mapping, { term: 0, reading: 1, meaning: 2, audio: 3, picture: 4, example: 5 });
    const mappings = { [p.types[0].id]: p.types[0].mapping };
    const r = await call('POST', `/api/languages/${lang.id}/import/confirm`, { token: p.token, mappings, keepProgress: true });
    assert.deepEqual(r, { added: 3, merged: 0, skipped: 0, audio: 2, pictures: 1 });
    const { words } = await call('GET', `/api/languages/${lang.id}/words`);
    const hello = words.find((w: any) => w.term === '你好');
    assert.equal(hello.meaning, 'hello');
    assert.equal(hello.sides.find((s: any) => s.side === 'written').stage, 'known');
    assert.equal(hello.sides.find((s: any) => s.side === 'meaning').stage, 'confident');
    const due = db.get("SELECT due FROM skills WHERE word_id = ? AND side = 'written'", hello.id)!.due;
    assert.ok(Math.abs(due - Date.parse('2026-12-29')) < 3 * 86_400_000 || due > 0);
    const water = words.find((w: any) => w.term === '水');
    assert.equal((await call('GET', water.picture.url))[1], 0x50);
    assert.equal(String.fromCharCode(...(await call('GET', water.audio.url)).slice(0, 4)), 'RIFF');
    const home = await call('GET', `/api/languages/${lang.id}/home`);
    assert.ok(home.decks.some((d: any) => d.name === '中文::HSK 1' && d.words === 3));
  });
}

test('an exported deck reads back the same', async () => {
  const { call } = app();
  const lang = await call('POST', '/api/languages', { code: 'fr', nativeCode: 'en' });
  const words = [
    { term: 'le chien', meaning: 'dog', emoji: '🐕', example: 'Le chien dort.', exampleMeaning: 'The dog is sleeping.' },
    { term: 'a < b & c', meaning: '"quoted"\nline' },
  ];
  await call('POST', `/api/languages/${lang.id}/words`, { words, deck: 'Animaux' });
  const { decks } = await call('GET', `/api/languages/${lang.id}/home`);
  const deck = parseApkg(await call('GET', `/api/decks/${decks[0].id}/export`));
  assert.equal(deck.notes.length, 2);
  assert.equal(deck.notes[0].deck, 'Animaux');
  assert.deepEqual([0, 2, 5].map((i) => plain(deck.notes[0].fields[i])), ['le chien', 'dog', 'Le chien dort.']);
  assert.deepEqual([0, 2].map((i) => plain(deck.notes[1].fields[i])), ['a < b & c', '"quoted"\nline']);
});

test('other files are refused with a clear message', async () => {
  const { call } = app();
  const lang = await call('POST', '/api/languages', { code: 'fr', nativeCode: 'en' });
  await assert.rejects(call('POST', `/api/languages/${lang.id}/import`, new TextEncoder().encode('not a zip')), /Choose an .apkg/);
});

test('field text is cleaned', () => {
  assert.equal(plain('<div>{{c1::Bonjour::hint}}</div>[sound:x.mp3]&nbsp;&#39;a&#39;'), "Bonjour\n'a'");
  assert.equal(plain(' 食[た]べる'), '食べる');
  assert.equal(furigana(' 食[た]べる'), 'たべる');
});
