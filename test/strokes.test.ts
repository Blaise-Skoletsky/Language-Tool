import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { backwards, fits, type Point } from '../src/shared/strokes.ts';
import { ROOT } from './helpers.ts';

const CHARS = [...'我你好是人不他她娃哇挖袜什么这那谁叫名字中国吗水吃喝茶想有很一二三四五十个多少钱今天明去来在家的'];
const lines = (char: string): Point[][] => JSON.parse(readFileSync(join(ROOT, 'node_modules', 'hanzi-writer-data', `${char}.json`), 'utf8')).medians.map((s: number[][]) => s.map(([x, y]) => ({ x, y })));

/** The same shaky hand on every run. */
function random(seed: number) {
  return () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
}

/** A stroke as a mouse would draw it: off its place, tilted, too long or short, and trembling. */
function shaky(line: Point[], next: () => number): Point[] {
  const about = (n: number) => (next() * 2 - 1) * n;
  const [dx, dy, tilt, size] = [about(80), about(80), about(0.3), 1 + about(0.3)];
  const [cx, cy] = [line.reduce((a, p) => a + p.x, 0) / line.length, line.reduce((a, p) => a + p.y, 0) / line.length];
  const dense = line.slice(1).flatMap((p, i) => [0, 0.25, 0.5, 0.75].map((t) => ({ x: line[i].x + (p.x - line[i].x) * t, y: line[i].y + (p.y - line[i].y) * t }))).concat(line.at(-1)!);
  return dense.map((p) => {
    const [x, y] = [(p.x - cx) * size, (p.y - cy) * size];
    return { x: cx + x * Math.cos(tilt) - y * Math.sin(tilt) + dx + about(12), y: cy + x * Math.sin(tilt) + y * Math.cos(tilt) + dy + about(12) };
  });
}

function rate(check: (drawn: Point[], strokes: Point[][], at: number) => boolean, draw: (strokes: Point[][], at: number, next: () => number) => Point[] | null): number {
  const next = random(7);
  let [yes, all] = [0, 0];
  for (const char of CHARS) {
    const strokes = lines(char);
    strokes.forEach((_, at) => {
      for (let i = 0; i < 20; i++) {
        const drawn = draw(strokes, at, next);
        if (!drawn) return;
        all++;
        if (check(drawn, strokes, at)) yes++;
      }
    });
  }
  return yes / all;
}

test('a shaky stroke in about the right place counts', () => {
  const right = rate(fits, (s, at, next) => shaky(s[at], next));
  assert.ok(right > 0.98, `${right}`);
});

test('the short first stroke of 我, 娃 and others is accepted', () => {
  const next = random(3);
  for (const char of '我你娃哇挖袜他') {
    const strokes = lines(char);
    for (let i = 0; i < 50; i++) assert.ok(fits(shaky(strokes[0], next), strokes, 0), char);
  }
});

test('a straight line passes for a stroke that is nearly straight', () => {
  const strokes = lines('我');
  assert.ok(fits([strokes[0][0], strokes[0].at(-1)!], strokes, 0));
});

test('a stroke drawn backwards does not count, and is recognised', () => {
  const flip = (s: Point[][], at: number, next: () => number) => shaky(s[at], next).reverse();
  assert.ok(rate(fits, flip) < 0.03, `${rate(fits, flip)}`);
  assert.ok(rate(backwards, flip) > 0.95);
});

test('a scribble or a stroke from the other side of the box does not count', () => {
  const strokes = lines('我');
  assert.ok(!fits([{ x: 900, y: 100 }, { x: 800, y: 60 }], strokes, 0));
  assert.ok(!fits([{ x: 100, y: 100 }, { x: 900, y: 800 }, { x: 100, y: 800 }, { x: 900, y: 100 }], strokes, 0));
});
