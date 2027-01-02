import assert from 'node:assert/strict';
import { test } from 'node:test';
import { anyLength } from '../src/shared/whisper.ts';

const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
const NAME = text('embed_positions.weight');
const input = [0x0a, NAME.length, ...NAME]; // The name as the input of a step.
const table = [0x42, NAME.length, ...NAME]; // The name of the table itself.

test('the table of positions is renamed once, and the steps that cut it are added at the end', () => {
  const model = Uint8Array.from([1, 2, ...input, 3, ...table, 4]);
  const out = anyLength(model);
  const own = out.subarray(0, model.length);
  const at = 2 + input.length + 1 + 2;
  assert.equal(own[at], 88);
  assert.deepEqual([...own.subarray(0, at)], [...model.subarray(0, at)]);
  assert.deepEqual([...own.subarray(at + 1)], [...model.subarray(at + 1)]);
  assert.equal(out[model.length], 0x3a); // The graph of a model is its field 7.
  const length = out[model.length + 1] & 127 | out[model.length + 2] << 7;
  assert.equal(out.length, model.length + 3 + length);
});

test('a model that is built differently is left alone', () => {
  for (const model of [[1, 2, ...input], [...table, ...table], []]) assert.deepEqual([...anyLength(Uint8Array.from(model))], model);
});
