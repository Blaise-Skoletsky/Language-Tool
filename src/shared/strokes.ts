// Judges a stroke drawn with a mouse. What counts is where it is, roughly which
// way it goes, and that it is this stroke's turn. Shaky lines, small angles,
// lengths and missing hooks do not matter. Coordinates are those of the stroke
// data, where a character is 1024 units wide.

export interface Point {
  x: number;
  y: number;
}

const STEPS = 16;

const far = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const mean = (n: number[]) => n.reduce((a, b) => a + b, 0) / n.length;
const middle = (p: Point[]): Point => ({ x: mean(p.map((q) => q.x)), y: mean(p.map((q) => q.y)) });
const lengthOf = (p: Point[]) => p.slice(1).reduce((sum, q, i) => sum + far(p[i], q), 0);

/** The line as evenly spaced points. */
function even(line: Point[]): Point[] {
  const total = lengthOf(line);
  const out: Point[] = [];
  let i = 1;
  let passed = 0;
  for (let n = 0; n < STEPS; n++) {
    const at = (total * n) / (STEPS - 1);
    while (i < line.length - 1 && passed + far(line[i - 1], line[i]) < at) passed += far(line[i - 1], line[i++]);
    const piece = far(line[i - 1], line[i]) || 1;
    const t = Math.min(1, Math.max(0, (at - passed) / piece));
    out.push({ x: line[i - 1].x + (line[i].x - line[i - 1].x) * t, y: line[i - 1].y + (line[i].y - line[i - 1].y) * t });
  }
  return out;
}

/** How alike the directions of two lines are, from start to end: 1 is the same, -1 is backwards. */
function heading(a: Point[], b: Point[]): number {
  const [p, q] = [a, b].map((l) => ({ x: l.at(-1)!.x - l[0].x, y: l.at(-1)!.y - l[0].y }));
  return (p.x * q.x + p.y * q.y) / (Math.hypot(p.x, p.y) * Math.hypot(q.x, q.y) || 1);
}

/** A stroke that ends in a small hook may be drawn without it. */
function hookless(line: Point[]): Point[] | null {
  if (line.length < 3) return null;
  return far(line.at(-1)!, line.at(-2)!) < 0.3 * lengthOf(line) ? line.slice(0, -1) : null;
}

function gap(drawn: Point[], wanted: Point[], reach: number): number | null {
  const size = lengthOf(wanted);
  const own = lengthOf(drawn);
  if (own < size * 0.25 || own > size * 3 + 150) return null;
  const [a, b] = [even(drawn), even(wanted)];
  // Short dots are hard to aim, so almost any slant will do.
  if (heading(a, b) < (size < 260 ? 0.1 : 0.45)) return null;
  const [m, n] = [middle(a), middle(b)];
  if (far(m, n) > reach) return null;
  const shape = mean(a.map((p, i) => Math.hypot(p.x - m.x - b[i].x + n.x, p.y - m.y - b[i].y + n.y)));
  if (shape > 60 + size * 0.22) return null;
  return mean(a.map((p, i) => far(p, b[i])));
}

function closest(drawn: Point[], wanted: Point[], reach = 270): number | null {
  const all = [wanted, hookless(wanted)].map((w) => w && gap(drawn, w, reach)).filter((g) => g !== null);
  return all.length ? Math.min(...all) : null;
}

/** Whether the line can pass for stroke number `at`. `strokes` are the middle lines of the whole character. */
export function fits(drawn: Point[], strokes: Point[][], at: number): boolean {
  if (drawn.length < 2) return false;
  // Nothing on the empty pad shows where the first stroke belongs.
  const here = closest(drawn, strokes[at], at ? 270 : 400);
  if (here === null) return false;
  if (here < 110) return true;
  // Far from its place and right on top of a later stroke: that one was drawn too early.
  return !strokes.slice(at + 1).some((s) => (closest(drawn, s) ?? Infinity) < here * 0.4);
}

/** The right line, drawn from its end to its start. */
export const backwards = (drawn: Point[], strokes: Point[][], at: number): boolean => fits([...drawn].reverse(), strokes, at);
