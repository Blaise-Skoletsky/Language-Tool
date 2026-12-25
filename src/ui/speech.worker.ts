import { AutoTokenizer, env, pipeline, StyleTextToSpeech2Model, Tensor, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';
import ESpeak from 'espeak-ng';
import espeakWasm from 'espeak-ng/dist/espeak-ng.wasm?url';
import ortModule from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url';
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import { mandarinPhonemes } from '../shared/mandarin.ts';
import { fits, listen, framed } from './fits.ts';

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

/** Hears one word: what was written down, and whether it could be the word that was asked for. */
async function hearWord(audio: Float32Array, lang: string, size: string, want: string[], others: string[]): Promise<{ text: string; fits: boolean }> {
  const run: any = await recognizer(size);
  const heard = await listen(run, framed(audio));
  const right = want.length > 0 && others.length >= 6 && (await fits(run, heard.part, lang, want, others));
  // What it sounds like is only worth the time when it does not fit.
  if (right) return { text: want[0], fits: true };
  const out = await run.model.generate({ input_features: heard.features, encoder_outputs: heard.whole, language: lang, task: 'transcribe', max_new_tokens: 40 });
  return { text: spoken(run.tokenizer.batch_decode(out, { skip_special_tokens: true })[0]), fits: false };
}

/** On silence the model tends to write stock phrases from video subtitles. */
function spoken(text: unknown): string {
  const s = String(text ?? '').trim();
  return /^[[(♪]|字幕|sous-titr|thanks for watching|amara\.org/i.test(s) ? '' : s;
}

async function hear(audio: Float32Array, lang: string, size: string): Promise<string> {
  const run = await recognizer(size);
  const out: any = await run(audio, { language: lang, task: 'transcribe', max_new_tokens: 120 } as any);
  return spoken(out.text);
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
