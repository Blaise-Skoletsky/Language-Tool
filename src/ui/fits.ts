import { Tensor } from '@huggingface/transformers';

// Speech recognition is trained on sentences. Given a lone word it writes down
// something else about half the time, in Chinese even more often. But it still
// tells the right word from others, so that is what it is asked.

// How far ahead of the third best other word it has to be, as a log probability.
// Not the best one, because "on" and "en" would win over a right "homme" whenever
// they happen to be among the others. Measured on beginner words: in Chinese all 23
// words of a real speaker pass and 19 of 24 of the computer voice, in French 10 of 12
// cut from real sentences and 12 of 14 of the computer voice. One wrong word in four
// passes too, which is the lesser mistake. A word that fails is still written down and compared.
const RIVAL = 2;
const LEAD = (lang: string) => (lang === 'zh' ? 1 : 0.25);
/** The shortest recording, in seconds, that a word is heard in. French is heard better with some quiet after it, Chinese without. */
export const LEAST = (lang: string) => (lang === 'zh' ? 0 : 3);
const PRIOR = 0.5;
const ROWS = 900; // Times the length of the recording, in frames.
const FRAMES = 50; // Of the encoder, in a second.

type Ort = { dims: readonly number[]; data: any };
/** A recording as the decoder wants it: what it remembers after the opening marks, and its first guess. */
interface Heard { memory: Record<string, Ort>; first: Float32Array }

let hush: Promise<Tensor> | null = null;
const opened = new WeakMap<Tensor, Map<string, Promise<Heard>>>();
/** What each text scores in silence, which never changes. */
const silence = new Map<string, number>();

/** A word with half a second of quiet on each side. With less, recognition gets much worse, and more only takes time. */
export function framed(audio: Float32Array): Float32Array {
  const step = 320; // 20 ms
  const loud: number[] = [];
  for (let i = 0; i + step <= audio.length; i += step) loud.push(Math.sqrt(audio.subarray(i, i + step).reduce((n, v) => n + v * v, 0) / step));
  const floor = Math.max(0.002, Math.max(...loud) * 0.06);
  const first = loud.findIndex((v) => v > floor);
  if (first < 0) return audio;
  const from = Math.max(0, first * step - 4800);
  const own = audio.slice(from, (loud.findLastIndex((v) => v > floor) + 1) * step + 6400);
  const out = new Float32Array(own.length + 6400);
  out.set(own, 3200);
  return out;
}

/** What the encoder makes of a recording, without the empty rest of its 30 seconds. */
export async function listen(run: any, audio: Float32Array, seconds = 0): Promise<{ features: Tensor; whole: Tensor; part: Tensor }> {
  const length = Math.min(480_000, Math.ceil(Math.max(audio.length, seconds * 16_000) / 3200) * 3200);
  const { input_features } = await run.processor.feature_extractor(audio, { max_length: length });
  const { last_hidden_state: whole } = await run.model.sessions.model.run({ input_features: input_features.ort_tensor ?? input_features });
  const [, , width] = whole.dims;
  const frames = Math.min(whole.dims[1], Math.ceil((audio.length / 16_000 + 0.5) * FRAMES));
  return { features: input_features, whole: new Tensor('float32', whole.data, whole.dims), part: new Tensor('float32', whole.data.slice(0, frames * width), [1, frames, width]) };
}

/** The log probability of each of a row's tokens. */
function chance(logits: Float32Array, at: number, size: number): (id: number) => number {
  const row = logits.subarray(at, at + size);
  let most = -Infinity;
  for (const v of row) if (v > most) most = v;
  let all = 0;
  for (const v of row) if (v > most - 20) all += Math.exp(v - most);
  const total = most + Math.log(all);
  return (id) => row[id] - total;
}

const decode = (run: any, ids: number[], rows: number, heard: Tensor, past: Record<string, Ort> | null) => {
  const net = run.model.sessions.decoder_model_merged;
  const ort = (type: any, data: any, dims: number[]) => new Tensor(type, data, dims).ort_tensor;
  const feeds: Record<string, unknown> = {
    input_ids: ort('int64', BigInt64Array.from(ids, BigInt), [rows, ids.length / rows]),
    use_cache_branch: ort('bool', new Uint8Array([past ? 1 : 0]), [1]),
  };
  const { decoder_attention_heads: heads, d_model: width } = run.model.config;
  for (const name of net.inputNames as string[]) {
    if (name === 'encoder_hidden_states') {
      // With a memory it is not read, but it has to be there.
      feeds[name] = past ? ort('float32', new Float32Array(rows * width), [rows, 1, width]) : heard.ort_tensor;
    } else if (name.startsWith('past_key_values')) {
      const own = past?.[name.replace('past_key_values', 'present')];
      if (!own) feeds[name] = ort('float32', new Float32Array(0), [rows, heads, 0, width / heads]);
      else {
        const all = new Float32Array(own.data.length * rows);
        for (let i = 0; i < rows; i++) all.set(own.data, i * own.data.length);
        feeds[name] = ort('float32', all, [rows, ...own.dims.slice(1)]);
      }
    }
  }
  return net.run(feeds) as Promise<Record<string, Ort>>;
};

/** Reads the opening marks once for a recording. Every text continues from there. */
function open(run: any, heard: Tensor, start: number[]): Promise<Heard> {
  let all = opened.get(heard);
  if (!all) opened.set(heard, (all = new Map()));
  const key = start.join();
  if (!all.has(key)) {
    all.set(key, decode(run, start, 1, heard, null).then(({ logits, ...memory }) => {
      const size = logits.dims[2];
      return { memory, first: (logits.data as Float32Array).slice((start.length - 1) * size, start.length * size) };
    }));
  }
  return all.get(key)!;
}

/** How well each text fits a recording, as a log probability. */
async function fit(run: any, heard: Tensor, start: number[], texts: number[][]): Promise<number[]> {
  const end = run.model.generation_config.eos_token_id;
  const stop = Array.isArray(end) ? end[0] : end;
  const { memory, first } = await open(run, heard, start);
  // A text that is the beginning of another one is read along with it.
  const rows: number[][] = [];
  for (const t of [...texts].sort((a, b) => b.length - a.length)) if (!rows.some((r) => t.every((id, i) => r[i] === id))) rows.push(t);
  const frames = heard.dims[1];
  // The memory is copied for every row, so a long recording is done in smaller parts.
  const many = Math.max(1, Math.floor(ROWS / frames));
  const begin = chance(first, 0, first.length);
  const after = new Map<string, (id: number) => number>();
  for (let from = 0; from < rows.length; from += many) {
    const some = rows.slice(from, from + many);
    const length = some[0].length;
    const { logits } = await decode(run, some.flatMap((r) => [...r, ...Array(length - r.length).fill(stop)]), some.length, heard, memory);
    const size = logits.dims[2];
    some.forEach((r, i) => r.forEach((_, j) => after.set(r.slice(0, j + 1).join(), chance(logits.data, (i * length + j) * size, size))));
  }
  return texts.map((t) => [...t, stop].reduce((sum, id, j) => sum + (j ? after.get(t.slice(0, j).join())! : begin)(id), 0));
}

/**
 * Whether a recording could be one of the wanted words. The model often writes
 * down something else for a lone word, but it still tells the right word from
 * others. What it would expect to hear in silence is taken off, because it
 * favours common words.
 */
export async function fits(run: any, heard: Tensor, lang: string, want: string[], others: string[]): Promise<boolean> {
  return (await margin(run, heard, lang, want, others)) >= LEAD(lang);
}

// Written as a sentence and as a bare word. The model may expect either.
const forms = (lang: string, w: string) => (lang !== 'zh' && lang !== 'ja' ? [` ${w[0].toUpperCase()}${w.slice(1)}.`, ` ${w}`] : [`${w}。`, w]);
const encode = (run: any, s: string): number[] => [...run.tokenizer(s, { add_special_tokens: false }).input_ids.data].map(Number);
const opening = (run: any, lang: string) => encode(run, `<|startoftranscript|><|${lang}|><|transcribe|><|notimestamps|>`);

/** Scores the words in silence. This can be done while the learner is still speaking. */
export async function ready(run: any, lang: string, words: string[]): Promise<void> {
  hush ??= listen(run, new Float32Array(32_000).map(() => (Math.random() - 0.5) * 0.01)).then((h) => h.part);
  const fresh = words.flatMap((w) => forms(lang, w)).filter((t) => !silence.has(lang + t));
  if (fresh.length) (await fit(run, await hush, opening(run, lang), fresh.map((t) => encode(run, t)))).forEach((v, i) => silence.set(lang + fresh[i], v));
}

/** How far the best wanted word is ahead of the third best other one. */
export async function margin(run: any, heard: Tensor, lang: string, want: string[], others: string[]): Promise<number> {
  const words = [...want, ...others];
  await ready(run, lang, words);
  const texts = words.flatMap((w) => forms(lang, w));
  const said = await fit(run, heard, opening(run, lang), texts.map((t) => encode(run, t)));
  const silent = (i: number) => silence.get(lang + texts[i])!;
  const score = words.map((_, i) => Math.max(said[2 * i], said[2 * i + 1]) - PRIOR * Math.max(silent(2 * i), silent(2 * i + 1)));
  return Math.max(...score.slice(0, want.length)) - score.slice(want.length).sort((a, b) => b - a)[RIVAL];
}
