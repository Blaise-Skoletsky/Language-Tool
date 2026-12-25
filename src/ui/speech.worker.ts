import { AutoTokenizer, env, pipeline, StyleTextToSpeech2Model, Tensor, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';
import ESpeak from 'espeak-ng';
import espeakWasm from 'espeak-ng/dist/espeak-ng.wasm?url';
import ortModule from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url';
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import { mandarinPhonemes } from '../shared/mandarin.ts';

// Speech recognition and the computer voice both run here, on this computer.
// The models come through the app, which keeps them on disk.
env.allowLocalModels = false;
env.useBrowserCache = false;
// The library skips files whose address is not http, so it is given one and each request is sent to the app instead.
const HOST = 'https://models.invalid/';
const MODELS = `${self.location.origin}/api/models/`;
env.remoteHost = HOST;
env.fetch = (url: string | URL | Request, init?: RequestInit) => fetch(String(url).replace(HOST, MODELS), init);
const wasm = env.backends.onnx!.wasm!;
wasm.wasmPaths = { mjs: new URL(ortModule, self.location.origin).href, wasm: new URL(ortWasm, self.location.origin).href };
wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(8, navigator.hardwareConcurrency - 1)) : 1;

const VOICE_ZH = 'onnx-community/Kokoro-82M-v1.1-zh-ONNX';
const VOICE = 'onnx-community/Kokoro-82M-v1.0-ONNX';
// The voice for each language, and a second one to try if the first take is misheard.
const VOICES: Record<string, { model: string; names: string[]; espeak: string }> = {
  zh: { model: VOICE_ZH, names: ['zf_001', 'zm_010'], espeak: '' },
  fr: { model: VOICE, names: ['ff_siwis'], espeak: 'fr' },
  en: { model: VOICE, names: ['af_heart', 'am_michael'], espeak: 'en-us' },
  es: { model: VOICE, names: ['ef_dora', 'em_alex'], espeak: 'es' },
  it: { model: VOICE, names: ['if_sara', 'im_nicola'], espeak: 'it' },
  pt: { model: VOICE, names: ['pf_dora', 'pm_alex'], espeak: 'pt-br' },
  hi: { model: VOICE, names: ['hf_alpha', 'hm_omega'], espeak: 'hi' },
};

const once = new Map<string, Promise<unknown>>();
function keep<T>(key: string, make: () => Promise<T>): Promise<T> {
  if (!once.has(key)) {
    const p = make();
    once.set(key, p);
    p.catch(() => once.delete(key)); // A failed download can be tried again.
  }
  return once.get(key) as Promise<T>;
}

const sizes = new Map<string, { loaded: number; total: number }>();
function progress(e: any) {
  if (e.status !== 'progress' || !e.total) return;
  sizes.set(`${e.name}/${e.file}`, { loaded: e.loaded, total: e.total });
  const all = [...sizes.values()];
  self.postMessage({ progress: { loaded: all.reduce((n, s) => n + s.loaded, 0), total: all.reduce((n, s) => n + s.total, 0) } });
}

const recognizer = (size: string) =>
  keep(`hear-${size}`, () => pipeline('automatic-speech-recognition', `onnx-community/whisper-${size}`, { dtype: 'q8', device: 'wasm', progress_callback: progress }) as Promise<AutomaticSpeechRecognitionPipeline>);

const voice = (model: string) =>
  keep(model, async () => {
    const [net, tokenizer] = await Promise.all([
      StyleTextToSpeech2Model.from_pretrained(model, { dtype: 'q8', device: 'wasm', progress_callback: progress }),
      AutoTokenizer.from_pretrained(model, { progress_callback: progress }),
    ]);
    return { net, tokenizer };
  });

const style = (model: string, name: string) =>
  keep(`${model}/${name}`, async () => {
    const res = await fetch(`${MODELS}${model}/resolve/main/voices/${name}.bin`);
    if (!res.ok) throw new Error('voice');
    return new Float32Array(await res.arrayBuffer());
  });

async function phonemes(text: string, reading: string, lang: string): Promise<string | null> {
  if (lang === 'zh') return mandarinPhonemes(text, reading);
  const parts = text.split(/(?<=[.!?;:,…])\s+/).filter((p) => /\p{L}/u.test(p));
  const out: string[] = [];
  for (const part of parts) {
    const m = await ESpeak({ arguments: ['--phonout', 'out', '-q', '--ipa=3', '-v', VOICES[lang].espeak, part.replace(/^-+/, '')], locateFile: () => espeakWasm });
    const ipa = m.FS.readFile('out', { encoding: 'utf8' }).replace(/\([a-z-]+\)/g, '').replace(/[\u200d_-]/g, '').replace(/\s+/g, ' ').trim();
    out.push(ipa + (part.trim().match(/[.!?;:,…]$/)?.[0] ?? ''));
  }
  return out.join(' ') || null;
}

async function speak(text: string, reading: string, lang: string, take: number): Promise<Float32Array> {
  const v = VOICES[lang];
  const ph = v && (await phonemes(text, reading, lang));
  if (!ph) throw new Error('unspeakable');
  const [{ net, tokenizer }, styles] = await Promise.all([voice(v.model), style(v.model, v.names[take % v.names.length])]);
  const { input_ids } = tokenizer(ph, { truncation: true });
  const n = Math.min(Math.max(input_ids.dims.at(-1)! - 2, 0), 509);
  const { waveform } = await net({ input_ids, style: new Tensor('float32', styles.slice(n * 256, n * 256 + 256), [1, 256]), speed: new Tensor('float32', [1], [1]) });
  return waveform.data as Float32Array;
}

// ---- One word --------------------------------------------------------------

const LEAD = 1; // How far behind the best other word it may be. Measured on single words: 95% of right ones pass.
const PRIOR = 0.5;
const FRAMES = 50; // Of the encoder, in a second.

let hush: Tensor | null = null;

/** What the encoder makes of a recording, without the empty rest of its 30 seconds. */
async function listen(run: any, audio: Float32Array): Promise<{ whole: Tensor; part: Tensor }> {
  const { input_features } = await run.processor(audio);
  const { last_hidden_state: whole } = await run.model.sessions.model.run({ input_features: input_features.ort_tensor ?? input_features });
  const [, , width] = whole.dims;
  const frames = Math.min(whole.dims[1], Math.ceil((audio.length / 16_000 + 0.5) * FRAMES));
  return { whole: new Tensor('float32', whole.data, whole.dims), part: new Tensor('float32', whole.data.slice(0, frames * width), [1, frames, width]) };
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
async function fits(run: any, heard: Tensor, lang: string, want: string[], others: string[]): Promise<boolean> {
  const encode = (s: string): number[] => [...run.tokenizer(s, { add_special_tokens: false }).input_ids.data].map(Number);
  const start = encode(`<|startoftranscript|><|${lang}|><|transcribe|><|notimestamps|>`);
  const spaced = lang !== 'zh' && lang !== 'ja';
  // Written as a sentence and as a bare word.
  const forms = (w: string) => (spaced ? [` ${w[0].toUpperCase()}${w.slice(1)}.`, ` ${w}`] : [`${w}。`, w]);
  const texts = [...want, ...others].flatMap(forms).map(encode);
  hush ??= (await listen(run, new Float32Array(32_000).map(() => (Math.random() - 0.5) * 0.01))).part;
  const said = await fit(run, heard, start, texts);
  const silent = await fit(run, hush, start, texts);
  const best = (from: number[], i: number) => Math.max(from[2 * i], from[2 * i + 1]);
  const score = [...want, ...others].map((_, i) => best(said, i) - PRIOR * best(silent, i));
  return Math.max(...score.slice(0, want.length)) >= Math.max(...score.slice(want.length)) - LEAD;
}

/** Hears one word: what was written down, and whether it could be the word that was asked for. */
async function hearWord(audio: Float32Array, lang: string, size: string, want: string[], others: string[]): Promise<{ text: string; fits: boolean }> {
  const run = await recognizer(size);
  const text = await hear(audio, lang, size);
  if (!want.length || others.length < 6) return { text, fits: false };
  const { part } = await listen(run, audio);
  return { text, fits: await fits(run, part, lang, want, others) };
}

async function hear(audio: Float32Array, lang: string, size: string): Promise<string> {
  const run = await recognizer(size);
  const out: any = await run(audio, { language: lang, task: 'transcribe', max_new_tokens: 120 } as any);
  const text = String(out.text ?? '').trim();
  // On silence the model tends to write stock phrases from video subtitles.
  return /^[[(♪]|字幕|sous-titr|thanks for watching|amara\.org/i.test(text) ? '' : text;
}

// One job at a time: two at once would fight over the same processor threads.
let line: Promise<unknown> = Promise.resolve();
self.onmessage = ({ data }) => {
  line = line.then(async () => {
    try {
      const result = data.type === 'word' ? await hearWord(data.audio, data.lang, data.size, data.want, data.others)
        : data.type === 'hear' ? await hear(data.audio, data.lang, data.size)
        : data.type === 'speak' ? await speak(data.text, data.reading, data.lang, data.take)
        : (await Promise.all([recognizer(data.size), ...(VOICES[data.lang] ? [voice(VOICES[data.lang].model)] : [])]), null);
      self.postMessage({ id: data.id, result });
    } catch (e) {
      console.error(e);
      self.postMessage({ id: data.id, error: String((e as Error)?.message ?? e) });
    }
  });
};
