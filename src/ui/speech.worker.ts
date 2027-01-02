import { AutoTokenizer, env, pipeline, StyleTextToSpeech2Model, Tensor, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';
import * as ort from 'onnxruntime-web/webgpu';
import ESpeak from 'espeak-ng';
import espeakWasm from 'espeak-ng/dist/espeak-ng.wasm?url';
import ortModule from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url';
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import { mandarinPhonemes } from '../shared/mandarin.ts';
import { PIPER, SUPERTONIC, speakPiper, speakSupertonic, VOICES, type PiperConfig, type Spoken, type Supertonic, type SupertonicStyle } from '../shared/voices.ts';
import { anyLength } from '../shared/whisper.ts';
import { fits, framed, LEAST, listen, ready } from './fits.ts';

// Speech recognition and the computer voice run here, on this computer. The app
// starts this twice, so that making a sound never holds up hearing the learner.
// The models come through the app, which keeps them on disk.
env.allowLocalModels = false;
env.useBrowserCache = false;
// The library skips files whose address is not http, so it is given one and each request is sent to the app instead.
const HOST = 'https://models.invalid/';
const MODELS = `${self.location.origin}/api/models/`;
const ENCODER = /whisper.*encoder_model.*\.onnx$/;
env.remoteHost = HOST;
env.fetch = async (url: string | URL | Request, init?: RequestInit) => {
  if (!ENCODER.test(String(url))) return fetch(String(url).replace(HOST, MODELS), init);
  const model = anyLength(new Uint8Array(await (await download(String(url).replace(HOST, ''))).arrayBuffer()));
  return new Response(model, { headers: { 'Content-Length': String(model.length) } });
};
const wasm = env.backends.onnx!.wasm!;
wasm.wasmPaths = { mjs: new URL(ortModule, self.location.origin).href, wasm: new URL(ortWasm, self.location.origin).href };
wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(8, navigator.hardwareConcurrency - 1)) : 1;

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
  // The encoder is counted while it downloads, not again when the library gets it.
  if (e.status !== 'progress' || !e.total || (e.file && ENCODER.test(`${e.name}/${e.file}`))) return;
  sizes.set(`${e.name}/${e.file}`, { loaded: e.loaded, total: e.total });
  const all = [...sizes.values()];
  self.postMessage({ progress: { loaded: all.reduce((n, s) => n + s.loaded, 0), total: all.reduce((n, s) => n + s.total, 0) } });
}

const recognizer = (size: string) =>
  keep(`hear-${size}`, () => pipeline('automatic-speech-recognition', `onnx-community/whisper-${size}`, { dtype: 'q8', device: 'wasm', progress_callback: progress }) as Promise<AutomaticSpeechRecognitionPipeline>);

const kokoro = (model: string) =>
  keep(model, async () => {
    const [net, tokenizer] = await Promise.all([
      // The smallest version of the Chinese voice answers most short words with silence.
      StyleTextToSpeech2Model.from_pretrained(model, { dtype: model.includes('-zh-') ? 'q4f16' : 'q8', device: 'wasm', progress_callback: progress }),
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

/** Downloads a file and counts it in the progress bar. The app keeps it on disk. */
async function download(path: string): Promise<Response> {
  const res = await fetch(MODELS + path);
  if (!res.ok || !res.body) throw new Error('voice');
  const total = Number(res.headers.get('Content-Length'));
  let loaded = 0;
  return new Response(res.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, ctl) {
      loaded += chunk.length;
      progress({ status: 'progress', name: path, file: '', loaded, total });
      ctl.enqueue(chunk);
    },
  })));
}
const load = async <T,>(path: string) => (await download(path)).json() as Promise<T>;
const session = async (path: string) => ort.InferenceSession.create(new Uint8Array(await (await download(path)).arrayBuffer()), { executionProviders: ['wasm'] });

const piper = (path: string) =>
  keep(path, async () => {
    const [config, net] = await Promise.all([load<PiperConfig>(`${PIPER}/${path}.onnx.json`), session(`${PIPER}/${path}.onnx`)]);
    return { config, net };
  });

const supertonic = () =>
  keep('supertonic', async (): Promise<Supertonic> => {
    const [indexer, config, duration, text, estimator, vocoder] = await Promise.all([
      load<number[]>(`${SUPERTONIC}/onnx/unicode_indexer.json`), load<Supertonic['config']>(`${SUPERTONIC}/onnx/tts.json`),
      ...['duration_predictor', 'text_encoder', 'vector_estimator', 'vocoder'].map((f) => session(`${SUPERTONIC}/onnx/${f}.onnx`)),
    ] as const) as [number[], Supertonic['config'], ...ort.InferenceSession[]];
    return { indexer, config, duration, text, estimator, vocoder };
  });
const supertonicStyle = (name: string) => keep(`supertonic/${name}`, () => load<SupertonicStyle>(`${SUPERTONIC}/voice_styles/${name}.json`));

/** Downloads the voice of a language, if it has one. */
async function prepareVoice(lang: string): Promise<void> {
  const v = VOICES[lang];
  if (v?.engine === 'kokoro') await kokoro(v.model);
  else if (v?.engine === 'piper') await piper(v.path);
  else if (v) await Promise.all([supertonic(), ...v.names.map(supertonicStyle)]);
}

async function espeak(text: string, voice: string): Promise<string | null> {
  const parts = text.split(/(?<=[.!?;:,…])\s+/).filter((p) => /\p{L}/u.test(p));
  const out: string[] = [];
  for (const part of parts) {
    const m = await ESpeak({ arguments: ['--phonout', 'out', '-q', '--ipa=3', '-v', voice, part.replace(/^-+/, '')], locateFile: () => espeakWasm });
    const ipa = m.FS.readFile('out', { encoding: 'utf8' }).replace(/\([a-z-]+\)/g, '').replace(/[\u200d_-]/g, '').replace(/\s+/g, ' ').trim();
    out.push(ipa + (part.trim().match(/[.!?;:,…]$/)?.[0] ?? ''));
  }
  return out.join(' ') || null;
}

async function speak(text: string, reading: string, lang: string, take: number): Promise<Spoken> {
  const v = VOICES[lang];
  if (!v) throw new Error('unspeakable');
  if (v.engine === 'supertonic') {
    const [model, look] = await Promise.all([supertonic(), supertonicStyle(v.names[take % v.names.length])]);
    return speakSupertonic(ort, model, look, text, v.reads);
  }
  if (v.engine === 'piper') {
    const { net, config } = await piper(v.path);
    const ph = await espeak(text, config.espeak.voice);
    if (!ph) throw new Error('unspeakable');
    return speakPiper(ort, net, config, ph, take);
  }
  const ph = lang === 'zh' ? mandarinPhonemes(text, reading) : await espeak(text, v.espeak);
  if (!ph) throw new Error('unspeakable');
  const [{ net, tokenizer }, styles] = await Promise.all([kokoro(v.model), style(v.model, v.names[take % v.names.length])]);
  const { input_ids } = tokenizer(ph, { truncation: true });
  const n = Math.min(Math.max(input_ids.dims.at(-1)! - 2, 0), 509);
  for (let tries = 0; tries < 3; tries++) {
    const { waveform } = await net({ input_ids, style: new Tensor('float32', styles.slice(n * 256, n * 256 + 256), [1, 256]), speed: new Tensor('float32', [1], [1]) });
    // A model that lost its way gives something that is no sound at all.
    if (!(waveform.data as Float32Array).some(Number.isNaN)) return { data: waveform.data as Float32Array, rate: 24_000 };
  }
  throw new Error('unspeakable');
}

/** Whether a recording could be one of the wanted words. */
async function hearWord(audio: Float32Array, lang: string, size: string, want: string[], others: string[]): Promise<boolean> {
  const run: any = await recognizer(size);
  return fits(run, (await listen(run, framed(audio), LEAST(lang))).part, lang, want, others);
}

/** Loads the recognition and does the part of a word's check that doesn't need the recording. */
async function getReady(lang: string, size: string, words: string[]): Promise<null> {
  await ready(await recognizer(size), lang, words);
  return null;
}

/** On silence the model tends to write stock phrases from video subtitles. */
function spoken(text: unknown): string {
  const s = String(text ?? '').trim();
  return /^[[(♪]|字幕|sous-titr|thanks for watching|amara\.org/i.test(s) ? '' : s;
}

// Writing something down goes wrong when the recording ends right after the words: the last of them is
// repeated many times. Some seconds of quiet prevent it, and take far less time than filling up all thirty.
const ROOM = { word: 6, text: 10 };

async function hear(audio: Float32Array, lang: string, size: string, room: keyof typeof ROOM): Promise<string> {
  const run: any = await recognizer(size);
  const write = async (seconds: number) => {
    const { features, whole } = await listen(run, audio, seconds);
    const out = await run.model.generate({ input_features: features, encoder_outputs: whole, language: lang, task: 'transcribe', max_new_tokens: 120 });
    return spoken(run.tokenizer.batch_decode(out, { skip_special_tokens: true })[0]);
  };
  const text = await write(audio.length / 16_000 + ROOM[room]);
  return /(.{1,30}?)\1{4}/u.test(text) ? write(30) : text;
}

// One job at a time: two at once would fight over the same processor threads.
let line: Promise<unknown> = Promise.resolve();
self.onmessage = ({ data }) => {
  line = line.then(async () => {
    try {
      const result = data.type === 'word' ? await hearWord(data.audio, data.lang, data.size, data.want, data.others)
        : data.type === 'ready' ? await getReady(data.lang, data.size, data.words)
        : data.type === 'hear' ? await hear(data.audio, data.lang, data.size, data.room)
        : data.type === 'speak' ? await speak(data.text, data.reading, data.lang, data.take)
        : data.type === 'voice' ? await prepareVoice(data.lang)
        : (await recognizer(data.size), null);
      self.postMessage({ id: data.id, result });
    } catch (e) {
      console.error(e);
      self.postMessage({ id: data.id, error: String((e as Error)?.message ?? e) });
    }
  });
};
