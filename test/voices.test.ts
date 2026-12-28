import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LANGUAGES } from '../src/core/languages.ts';
import { app } from './helpers.ts';
import { piperIds, supertonicText, voiceSize, VOICES } from '../src/shared/voices.ts';

test('every voice belongs to a language in the picker', () => {
  const codes = new Set(LANGUAGES.map((l) => l.code));
  for (const code of Object.keys(VOICES)) assert.ok(codes.has(code), code);
  assert.equal(voiceSize('mk'), 0);
});

test('Piper gets each symbol with a pause after it, and unknown symbols are left out', () => {
  const map = { _: [0], '^': [1], $: [2], a: [14], '\u0303': [141] };
  // ã is taken apart into a and its tilde.
  assert.deepEqual(piperIds('ã☃a', map), [1, 0, 14, 0, 141, 0, 14, 0, 2]);
});

test('Supertonic gets tidy text between language marks', () => {
  assert.equal(supertonicText(' „Bok“ , svijete 🙂', 'hr'), '<hr>"Bok", svijete.</hr>');
  assert.equal(supertonicText('猫がいます。', 'ja'), `<ja>${'猫がいます。'.normalize('NFKD')}</ja>`);
});

test('only languages with a voice can be added', async () => {
  const { call } = app();
  assert.equal((await call('POST', '/api/languages', { code: 'de', nativeCode: 'he' })).name, 'German');
  await assert.rejects(call('POST', '/api/languages', { code: 'th', nativeCode: 'en' }), /no voice/);
  await assert.rejects(call('POST', '/api/languages', { name: 'Klingon' }), /no voice/);
  const { catalog } = await call('GET', '/api/state');
  assert.equal(catalog.filter((l: { voice: boolean }) => l.voice).length, Object.keys(VOICES).length);
});
