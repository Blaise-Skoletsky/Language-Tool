// Finds the melody of a voice: how high it is in every hundredth of a second.
// Plain arithmetic on the recording, so it takes a few hundredths of a second
// and needs no model.

export const STEP = 0.01; // Seconds between two points.
const RATE = 8_000; // Half of what is recorded. A voice is never higher than a few hundred turns a second.
const HOP = RATE * STEP;
const WINDOW = 320; // 40 ms, two turns of a very low voice.
const LOW = 65; // Hz
const HIGH = 520;
const SHORTEST = Math.floor(RATE / HIGH);
const LONGEST = Math.ceil(RATE / LOW);

export interface Melody {
  /** In semitones above 55 Hz, or NaN where there is no voice. */
  pitch: number[];
  /** Loudness in decibels, with the loudest point at 0. */
  loud: number[];
}

/** Reads a recording with 16,000 samples a second. */
export function melody(recording: Float32Array): Melody {
  const audio = half(recording);
  const frames = Math.max(0, Math.floor((audio.length - WINDOW - LONGEST) / HOP) + 1);
  const power: number[] = [];
  const means: number[] = [];
  for (let n = 0; n < frames; n++) {
    const at = n * HOP;
    let mean = 0;
    for (let i = 0; i < WINDOW; i++) mean += audio[at + i];
    mean /= WINDOW;
    let own = 0;
    for (let i = 0; i < WINDOW; i++) own += (audio[at + i] - mean) ** 2;
    power.push(own / WINDOW);
    means.push(mean);
  }
  const most = power.reduce((a, b) => Math.max(a, b), 1e-9);
  const loud = power.map((p) => 10 * Math.log10(Math.max(p, 1e-12) / most));
  return { pitch: track(power.map((p, n) => (loud[n] > -35 ? peaks(audio, n * HOP, means[n], p * WINDOW) : []))), loud };
}

function half(audio: Float32Array): Float32Array {
  const out = new Float32Array(audio.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = (audio[2 * i - 1] ?? 0) / 4 + audio[2 * i] / 2 + (audio[2 * i + 1] ?? 0) / 4;
  return out;
}

/** The delays at which a piece of sound repeats itself best. */
function peaks(audio: Float32Array, at: number, mean: number, own: number): { lag: number; fit: number }[] {
  const fits = new Float64Array(LONGEST + 1);
  let other = 0;
  for (let i = 0; i < WINDOW; i++) other += (audio[at + SHORTEST - 1 + i] - mean) ** 2;
  for (let lag = SHORTEST - 1; lag <= LONGEST; lag++) {
    let sum = 0;
    for (let i = 0; i < WINDOW; i++) sum += (audio[at + i] - mean) * (audio[at + lag + i] - mean);
    fits[lag] = sum / Math.sqrt(own * other + 1e-12);
    other += (audio[at + lag + WINDOW] - mean) ** 2 - (audio[at + lag] - mean) ** 2;
  }
  const found: { lag: number; fit: number }[] = [];
  for (let lag = SHORTEST; lag < LONGEST; lag++) {
    const [a, b, c] = [fits[lag - 1], fits[lag], fits[lag + 1]];
    if (b < 0.45 || b < a || b <= c) continue;
    const bend = a - 2 * b + c;
    found.push({ lag: lag + (bend ? (a - c) / (2 * bend) : 0), fit: b });
  }
  return found.sort((a, b) => b.fit - a.fit).slice(0, 6);
}

/** Picks one delay for each moment so that the voice never jumps an octave without a reason. */
function track(options: { lag: number; fit: number }[][]): number[] {
  const SILENT = 0.62; // A fit worse than this counts as no voice.
  const TURN = 0.25; // For starting or ending the voice.
  interface Node { pitch: number; cost: number; from: number }
  const rows: Node[][] = [];
  for (const [n, found] of options.entries()) {
    // A longer delay fits as well as the true one, so it has to be a little better.
    const row: Node[] = [{ pitch: NaN, cost: 1 - SILENT, from: -1 }, ...found.map((o) => ({ pitch: 12 * Math.log2(RATE / o.lag / 55), cost: 1 - o.fit + 0.02 * Math.log2(o.lag / SHORTEST), from: -1 }))];
    if (n) {
      for (const node of row) {
        let best = Infinity;
        rows[n - 1].forEach((before, i) => {
          const voiced = +!Number.isNaN(node.pitch) + +!Number.isNaN(before.pitch);
          const cost = before.cost + (voiced === 1 ? TURN : voiced === 2 ? Math.min(1, 0.09 * Math.max(0, Math.abs(node.pitch - before.pitch) - 0.3)) : 0);
          if (cost < best) (best = cost), (node.from = i);
        });
        node.cost += best;
      }
    }
    rows.push(row);
  }
  const out: number[] = [];
  let at = rows.length ? rows.at(-1)!.reduce((b, n, i, all) => (n.cost < all[b].cost ? i : b), 0) : 0;
  for (let n = rows.length - 1; n >= 0; n--) {
    out.unshift(rows[n][at].pitch);
    at = rows[n][at].from;
  }
  return out;
}
