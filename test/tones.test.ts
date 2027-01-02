import assert from 'node:assert/strict';
import { test } from 'node:test';
import { melody } from '../src/shared/pitch.ts';
import { readTones, targets, type Tone } from '../src/shared/tones.ts';

const RATE = 16_000;

/** A humming voice that follows the given heights, in semitones above `low`, with quiet around it. */
function voice(syllables: { heights: number[]; seconds: number }[], low = 110, gap = 0.06): Float32Array {
  const out: number[] = Array(RATE * 0.4).fill(0);
  let phase = 0;
  for (const { heights, seconds } of syllables) {
    const n = Math.round(seconds * RATE);
    for (let i = 0; i < n; i++) {
      const x = (i / n) * (heights.length - 1);
      const k = Math.min(heights.length - 2, Math.floor(x));
      phase += (2 * Math.PI * low * 2 ** ((heights[k] + (heights[k + 1] - heights[k]) * (x - k)) / 12)) / RATE;
      const swell = Math.min(1, i / 500, (n - i) / 800);
      out.push(0.2 * swell * (Math.sin(phase) + 0.6 * Math.sin(2 * phase) + 0.4 * Math.sin(3 * phase)));
    }
    out.push(...Array(Math.round(gap * RATE)).fill(0));
  }
  return Float32Array.from([...out, ...Array(RATE * 0.4).fill(0)]);
}

const SHAPES: Record<1 | 2 | 3 | 4, { heights: number[]; seconds: number }> = {
  1: { heights: [9, 9, 9], seconds: 0.45 }, 2: { heights: [4, 4, 6, 10], seconds: 0.42 },
  3: { heights: [5, 2.5, 0, 2.5, 5.5], seconds: 0.5 }, 4: { heights: [11, 9, 5, 1], seconds: 0.3 },
};

test('the height of a voice is found for low and high speakers', () => {
  for (const hz of [90, 140, 220, 380]) {
    const { pitch } = melody(voice([{ heights: [0, 0], seconds: 0.5 }], hz));
    const heard = pitch.filter((p) => !Number.isNaN(p));
    assert.ok(heard.length > 30, `${hz} Hz is heard`);
    for (const p of heard.slice(3, -3)) assert.ok(Math.abs(p - 12 * Math.log2(hz / 55)) < 0.5, `${hz} Hz, not ${55 * 2 ** (p / 12)}`);
  }
});

test('each tone is told from the others in a single syllable, for any voice', () => {
  for (const low of [95, 200]) {
    for (const said of [1, 2, 3, 4] as const) {
      const audio = voice([SHAPES[said]], low);
      for (const tone of [1, 2, 3, 4] as const) {
        const [r] = readTones(audio, [{ syllable: 'ma', tone, takes: [tone] }])!;
        // A wrong tone may stay unclear, but is never called right.
        if (tone === said) assert.equal(r.state, 'right', `said ${said}`);
        else assert.ok(r.state === 'unclear' || (r.state === 'off' && r.like === said), `said ${said}, wanted ${tone}: ${r.state} ${r.like}`);
      }
    }
  }
});

test('a short level tone is not taken for a falling one', () => {
  for (const heights of [[9, 9], [9, 8.2]]) {
    const [r] = readTones(voice([{ heights, seconds: 0.16 }], 180), [{ syllable: 'ta', tone: 1, takes: [1] }])!;
    assert.equal(r.state, 'right');
  }
});

test('a wrong tone is found in the right syllable of a word', () => {
  const audio = voice([SHAPES[1], SHAPES[4]], 180);
  const want = (a: Tone, b: Tone) => readTones(audio, [{ syllable: 'gāo', tone: a, takes: [a] }, { syllable: 'dà', tone: b, takes: [b] }])!.map((r) => r.state);
  assert.deepEqual(want(1, 4), ['right', 'right']);
  assert.equal(want(1, 2)[1], 'off');
});

test('silence and very short sounds say nothing about tones', () => {
  const want = [{ syllable: 'ma', tone: 1 as Tone, takes: [1 as Tone] }];
  assert.equal(readTones(new Float32Array(RATE), want), null);
  assert.equal(readTones(new Float32Array(100), want), null);
  assert.equal(readTones(voice([{ heights: [5, 5], seconds: 0.03 }]), want)?.some((r) => r.state === 'off') ?? false, false);
});

test('words are judged by the tones they are said with', () => {
  const said = (term: string, reading: string) => targets(term, reading)?.map((t) => t.tone).join('');
  assert.equal(said('你好', 'nǐ hǎo'), '23');
  assert.equal(said('不要', 'bù yào'), '24');
  assert.equal(said('一起', 'yī qǐ'), '43');
  assert.equal(said('一定', 'yī dìng'), '24');
  assert.equal(said('第一', 'dì yī'), '41');
  assert.equal(said('一月', 'yī yuè'), '14');
  assert.equal(said('朋友', 'péng you'), '25');
  assert.equal(said('哪儿', 'nǎr'), '3');
  assert.equal(said('女儿', 'nǚ ér'), '32');
  assert.equal(said('开始', 'kāishǐ'), '13');
  assert.equal(said('卡拉OK', ''), undefined);
  assert.deepEqual(targets('展览馆', 'zhǎn lǎn guǎn')!.map((t) => t.takes), [[2, 3], [2, 3], [3]]);
});
