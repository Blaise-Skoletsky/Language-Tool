import { Tensor } from '@huggingface/transformers';

// Speech recognition is trained on sentences. Given a lone word it writes down
// something else about half the time, in Chinese even more often. But it still
// tells the right word from others, so that is what it is asked.

// How far ahead of the third best other word it has to be, as a log probability.
// Not the best one, because "on" and "en" would win over a right "homme" whenever
// they happen to be among the others. Measured on single words said by the
// computer voice: 99% of right words pass in French and 94% in Chinese, where the
// text alone gave 58% and 32%. One wrong word in seven passes too, which is the
// lesser mistake.
const RIVAL = 2;
const LEAD = (lang: string) => (lang === 'zh' ? 2 : 0.25);
const PRIOR = 0.5;
const FRAMES = 50; // Of the encoder, in a second.

let hush: Tensor | null = null;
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
export async function listen(run: any, audio: Float32Array): Promise<{ features: Tensor; whole: Tensor; part: Tensor }> {
  const { input_features } = await run.processor(audio);
  const { last_hidden_state: whole } = await run.model.sessions.model.run({ input_features: input_features.ort_tensor ?? input_features });
  const [, , width] = whole.dims;
  const frames = Math.min(whole.dims[1], Math.ceil((audio.length / 16_000 + 0.5) * FRAMES));
  return { features: input_features, whole: new Tensor('float32', whole.data, whole.dims), part: new Tensor('float32', whole.data.slice(0, frames * width), [1, frames, width]) };
}

/** How well each text fits a recording, as a log probability. */
async function fit(run: any, heard: Tensor, start: number[], texts: number[][]): Promise<number[]> {
  const end = run.model.generation_config.eos_token_id;
  const stop = Array.isArray(end) ? end[0] : end;
  const count = texts.length;
  const [, frames, width] = heard.dims;
  const length = start.length + Math.max(...texts.map((t) => t.length));
  const ids = new BigInt64Array(count * length).fill(BigInt(stop));
  const states = new Float32Array(count * frames * width);
  texts.forEach((t, i) => {
    [...start, ...t].forEach((id, j) => (ids[i * length + j] = BigInt(id)));
    states.set(heard.data as Float32Array, i * frames * width);
  });
  const { logits } = await run.model.forward({ encoder_outputs: new Tensor('float32', states, [count, frames, width]), decoder_input_ids: new Tensor('int64', ids, [count, length]) });
  const size = logits.dims[2];
  return texts.map((t, i) => [...t, stop].reduce((sum, id, j) => {
    const at = (i * length + start.length - 1 + j) * size;
    const row = (logits.data as Float32Array).subarray(at, at + size);
    let most = -Infinity;
    for (const v of row) if (v > most) most = v;
    let all = 0;
    for (const v of row) all += Math.exp(v - most);
    return sum + row[id] - most - Math.log(all);
  }, 0));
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

/** How far the best wanted word is ahead of the third best other one. */
export async function margin(run: any, heard: Tensor, lang: string, want: string[], others: string[]): Promise<number> {
  const encode = (s: string): number[] => [...run.tokenizer(s, { add_special_tokens: false }).input_ids.data].map(Number);
  const start = encode(`<|startoftranscript|><|${lang}|><|transcribe|><|notimestamps|>`);
  const spaced = lang !== 'zh' && lang !== 'ja';
  // Written as a sentence and as a bare word. The model may expect either.
  const forms = (w: string) => (spaced ? [` ${w[0].toUpperCase()}${w.slice(1)}.`, ` ${w}`] : [`${w}。`, w]);
  const words = [...want, ...others];
  const texts = words.flatMap(forms);
  hush ??= (await listen(run, new Float32Array(32_000).map(() => (Math.random() - 0.5) * 0.01))).part;
  const fresh = texts.filter((t) => !silence.has(lang + t));
  if (fresh.length) (await fit(run, hush, start, fresh.map(encode))).forEach((v, i) => silence.set(lang + fresh[i], v));
  const said = await fit(run, heard, start, texts.map(encode));
  const silent = (i: number) => silence.get(lang + texts[i])!;
  const score = words.map((_, i) => Math.max(said[2 * i], said[2 * i + 1]) - PRIOR * Math.max(silent(2 * i), silent(2 * i + 1)));
  return Math.max(...score.slice(0, want.length)) - score.slice(want.length).sort((a, b) => b - a)[RIVAL];
}
