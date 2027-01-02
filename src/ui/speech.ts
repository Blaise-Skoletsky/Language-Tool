import { get, post, raw } from './api.ts';
import type { Expected, Verdict } from '../core/types.ts';
import { melody } from '../shared/pitch.ts';
import { readTones, targets, type Target } from '../shared/tones.ts';
import { takes, VOICES, type Spoken } from '../shared/voices.ts';

// Everything the app hears and says. A person's recording is always used when
// there is one. The computer voice fills the gaps and is always labelled.

let worker: Worker | null = null;
let next = 1;
const waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
const listeners = new Set<(p: { loaded: number; total: number }) => void>();
export const speech = { size: 'small' };

/** How fast sentences are played, from 0.5 to 2. The voice keeps its pitch. */
export const pace = { value: Number(localStorage.getItem('pace')) || 1 };
export function setPace(value: number): void {
  pace.value = value;
  localStorage.setItem('pace', String(value));
  if (playing && paced) playing.playbackRate = value;
}

// The worker does one job at a time. What the learner is waiting for goes ahead of sounds prepared for later.
interface Work {
  message: Record<string, unknown>;
  transfer: Transferable[];
  /** The clip this belongs to, or null for something the learner just did. */
  clip: string | null;
  id: number;
}
const line: Work[] = [];
const wanted = new Set<string>();
let busy = false;

function advance(): void {
  if (busy || !line.length) return;
  // Speaking comes before checking, so that a long text never waits for the checks of its earlier sentences.
  const rank = (w: Work) => (w.clip === null ? 3 : wanted.has(w.clip) ? (w.message.type === 'speak' ? 2 : 1) : 0);
  const work = line.reduce((best, w) => (rank(w) > rank(best) ? w : best));
  line.splice(line.indexOf(work), 1);
  busy = true;
  worker ??= startWorker();
  worker.postMessage({ ...work.message, id: work.id }, work.transfer);
}

function startWorker(): Worker {
  const w = new Worker(new URL('./speech.worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = ({ data }) => {
    if (data.progress) return listeners.forEach((f) => f(data.progress));
    const job = waiting.get(data.id);
    waiting.delete(data.id);
    busy = false;
    if (data.error) job?.reject(new Error(data.error));
    else job?.resolve(data.result);
    // The next step of the same clip is added first, so it can keep its place.
    setTimeout(advance);
  };
  w.onerror = () => {
    waiting.forEach((j) => j.reject(new Error('worker')));
    waiting.clear();
    line.length = 0;
    busy = false;
    worker = null;
  };
  return w;
}

function call<T>(message: Record<string, unknown>, clip: string | null = null, transfer: Transferable[] = []): Promise<T> {
  const id = next++;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    line.push({ message, transfer, clip, id });
    advance();
  });
}

export function onDownload(f: (p: { loaded: number; total: number }) => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

/** Downloads the speech models ahead of time. They stay on this computer. */
export const prepareSpeech = (lang: string) => call<null>({ type: 'prepare', lang, size: speech.size });

export const hear = (audio: Float32Array, lang: string, clip: string | null = null) => call<string>({ type: 'hear', audio, lang, size: speech.size }, clip);

/** Hears one word. `fits` says whether it could be one of the wanted ones, which is surer than the text for a lone word. */
export const hearWord = (audio: Float32Array, lang: string, { want, others }: Expected) => call<{ text: string; fits: boolean }>({ type: 'word', audio, lang, size: speech.size, want, others });

// ---- Playing ---------------------------------------------------------------

let playing: HTMLAudioElement | null = null;
let paced = false;
/** Whether the last sound was stopped before its end. */
let cut = false;

export function stopSound(): void {
  cut = !!playing;
  playing?.pause();
  playing = null;
  speechSynthesis?.cancel();
}

export function play(url: string, rate = 1, sentence = false): Promise<void> {
  stopSound();
  paced = sentence && rate === 1;
  const a = new Audio(url);
  a.playbackRate = paced ? pace.value : rate;
  playing = a;
  cut = false;
  return new Promise((resolve) => {
    a.onended = a.onerror = a.onpause = () => {
      if (playing === a) playing = null;
      resolve();
    };
    a.play().catch(() => resolve());
  });
}

export type VoiceKind = 'person' | 'deck' | 'computer' | 'checking' | 'unchecked' | 'system' | 'none';

interface Clip {
  url: string;
  kind: VoiceKind;
}

interface Making {
  /** The first sound there is, perhaps before it has been checked. */
  first: Promise<Clip>;
  done: Promise<Clip>;
}
const clips = new Map<string, Making>();

/** Finds or makes the sound of a text. `word` looks for a recording first. `soon` puts it ahead of the others. */
export function clip(text: string, lang: { id: number; code: string }, opts: { word?: boolean; reading?: string; soon?: boolean } = {}): Promise<Clip> {
  return making(text, lang, opts).done;
}

function making(text: string, lang: { id: number; code: string }, opts: { word?: boolean; reading?: string; soon?: boolean }): Making {
  const key = `${lang.code}|${text}|${opts.reading ?? ''}`;
  if (opts.soon) wanted.add(key);
  if (!clips.has(key)) {
    let early: (c: Clip) => void;
    const first = new Promise<Clip>((r) => (early = r));
    const done = make(text, lang, { ...opts, early: early! }, key).finally(() => wanted.delete(key));
    clips.set(key, { first: Promise.race([first, done]), done });
    done.then((c) => c.kind === 'none' && clips.delete(key), () => clips.delete(key));
  }
  return clips.get(key)!;
}

async function make(text: string, lang: { id: number; code: string }, opts: { word?: boolean; reading?: string; early?: (c: Clip) => void }, key: string): Promise<Clip> {
  if (opts.word) {
    const { url } = await get<{ url?: string }>(`/languages/${lang.id}/say?text=${encodeURIComponent(text)}`).catch(() => ({ url: undefined }));
    if (url) return { url, kind: 'person' };
  }
  const voice = VOICES[lang.code];
  if (!voice) return { url: '', kind: (await systemVoice(lang.code)) ? 'system' : 'none' };
  const name = opts.reading && lang.code === 'zh' && opts.word ? `${text} [${opts.reading}]` : text;
  // A short word can come out of the computer voice in a wrong tone, which speech recognition does not always notice.
  const tones = lang.code === 'zh' && opts.word ? targets(text, opts.reading ?? '') : null;
  const at = `/clip?lang=${lang.code}&text=${encodeURIComponent(name)}`;
  const kept = await raw('GET', at);
  if (kept.status === 200) {
    const sound = await kept.blob();
    const good = kept.headers.get('X-Verified') === '1' && (!tones || tonesFit(await samplesOf(sound), tones));
    return { url: URL.createObjectURL(sound), kind: good ? 'computer' : 'unchecked' };
  }
  try {
    let wav: Blob | null = null;
    let good = false;
    // The app listens to its own voice. If it hears something else, it tries another voice and otherwise says so.
    for (let take = 0; take < takes(voice) && !good; take++) {
      const { data, rate } = await call<Spoken>({ type: 'speak', text, reading: opts.word ? (opts.reading ?? '') : '', lang: lang.code, take }, key);
      const samples = trim(data, rate);
      const attempt = toWav(samples, rate);
      wav ??= attempt;
      if (!take) opts.early?.({ url: URL.createObjectURL(attempt), kind: 'checking' });
      const sound = await resample(samples, rate, 16_000);
      const heard = await hear(sound, lang.code, key);
      const { verdict } = await post<{ verdict: Verdict }>('/compare', { heard, text, lang: lang.code, tones: true });
      good = verdict === 'correct' && (!tones || tonesFit(sound, tones));
      if (good) wav = attempt;
    }
    await raw('PUT', `${at}&verified=${good ? 1 : 0}`, wav!);
    return { url: URL.createObjectURL(wav!), kind: good ? 'computer' : 'unchecked' };
  } catch {
    return { url: '', kind: (await systemVoice(lang.code)) ? 'system' : 'none' };
  }
}

/** Windows names a few languages by another code than the app does. */
const SYSTEM: Record<string, string[]> = { yue: ['zh-hk', 'yue'], no: ['nb', 'no'], tl: ['fil', 'tl'], jw: ['jv'] };

/** The browser fills its list of voices a moment after it is first asked. */
const listed = new Promise<void>((done) => {
  if (speechSynthesis.getVoices().length) return done();
  speechSynthesis.addEventListener('voiceschanged', () => done(), { once: true });
  setTimeout(done, 2000);
});

/** A voice that is installed on the computer itself, for languages that were added before the app needed a voice of its own. */
async function systemVoice(code: string): Promise<SpeechSynthesisVoice | undefined> {
  await listed;
  const fits = (tag: string) => (SYSTEM[code] ?? [code]).some((c) => tag === c || tag.startsWith(`${c}-`));
  return speechSynthesis.getVoices().find((v) => fits(v.lang.toLowerCase().replace('_', '-')));
}

const tonesFit = (sound: Float32Array, tones: Target[]) => !readTones(sound, tones)?.some((t) => t.state === 'off');

/** A sound file as 16,000 samples a second, the way a recording comes. */
export async function samplesOf(sound: Blob): Promise<Float32Array> {
  const ctx = new OfflineAudioContext(1, 1, 16_000);
  return (await ctx.decodeAudioData(await sound.arrayBuffer())).getChannelData(0);
}

/** The learner's own recording, without the quiet around it and about as loud as the other voices. */
export function ownClip(audio: Float32Array): string {
  const { loud } = melody(audio);
  const near = (l: number) => l > -30;
  const from = Math.max(0, loud.findIndex(near) * 160 - 2400);
  const own = audio.slice(from, loud.findLastIndex(near) * 160 + 4800);
  const most = own.reduce((n, v) => Math.max(n, Math.abs(v)), 0.02);
  return URL.createObjectURL(toWav(own.map((v) => (v * 0.8) / most), 16_000));
}

/** Plays a voice and then the learner, unless another sound comes in between. */
export async function playBoth(first: () => Promise<unknown>, own: string): Promise<void> {
  const said = first();
  const mine = turn;
  await said;
  if (mine === turn && !cut) await play(own);
}

let turn = 0;

/**
 * Says a text. A later call wins over an earlier one that is still being prepared.
 * With `onKind`, for conversation and reading aloud, a new computer voice is played while it is still being checked.
 */
export async function say(text: string, lang: { id: number; code: string }, opts: { word?: boolean; reading?: string; url?: string; rate?: number; onKind?: (k: VoiceKind) => void } = {}): Promise<VoiceKind> {
  const mine = ++turn;
  stopSound();
  const sentence = !opts.word;
  if (opts.url) {
    await play(opts.url, opts.rate, sentence);
    return 'person';
  }
  const m = making(text, lang, { ...opts, soon: true });
  if (opts.onKind) m.done.then((c) => opts.onKind!(c.kind), () => {});
  const c = await (opts.onKind ? m.first : m.done);
  if (mine !== turn) return c.kind;
  if (c.kind === 'checking') opts.onKind?.('checking');
  if (c.url) await play(c.url, opts.rate, sentence);
  else if (c.kind === 'system') {
    const u = new SpeechSynthesisUtterance(text);
    u.voice = (await systemVoice(lang.code)) ?? null;
    if (mine !== turn) return c.kind;
    u.lang = u.voice?.lang ?? lang.code;
    u.rate = (opts.rate ?? 1) * (sentence ? pace.value : 1);
    await new Promise<void>((r) => {
      u.onend = u.onerror = () => r();
      speechSynthesis.speak(u);
    });
  }
  return c.kind;
}

/** Whether the speech models for a language are on this computer, so sounds can be made without a download. */
export const speechReady = (code: string): boolean => localStorage.getItem(`speech-${code}-${speech.size}`) === 'true';

/** Whether the app can make sounds of its own in a language. Without a voice or its download, none are missing. */
export const makesSounds = (code: string): boolean => !!VOICES[code] && speechReady(code);

/** Cuts the silence that the voice leaves around a sentence, which makes reading aloud drag. */
function trim(data: Float32Array, rate: number): Float32Array {
  let from = 0;
  let to = data.length;
  while (from < to && Math.abs(data[from]) < 0.008) from++;
  while (to > from && Math.abs(data[to - 1]) < 0.008) to--;
  return to - from < rate / 10 ? data : data.slice(Math.max(0, from - Math.round(rate * 0.04)), Math.min(data.length, to + Math.round(rate * 0.12)));
}

async function resample(data: Float32Array, from: number, to: number): Promise<Float32Array> {
  const ctx = new OfflineAudioContext(1, Math.ceil((data.length * to) / from), to);
  const buffer = ctx.createBuffer(1, data.length, from);
  buffer.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.connect(ctx.destination);
  src.start();
  return (await ctx.startRendering()).getChannelData(0);
}

function toWav(data: Float32Array, rate: number): Blob {
  const view = new DataView(new ArrayBuffer(44 + data.length * 2));
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + data.length * 2, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, data.length * 2, true);
  data.forEach((v, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 32767, true));
  return new Blob([view.buffer], { type: 'audio/wav' });
}

// ---- Recording -------------------------------------------------------------

export interface Take {
  stop: () => void;
  done: Promise<Float32Array | null>;
}

/** Records until the speaker goes quiet, `stop` is called or `limit` seconds pass. Resolves to null if nobody spoke. */
export async function record(onLevel: (level: number) => void, limit = 12): Promise<Take> {
  stopSound();
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
  const ctx = new AudioContext();
  const meter = ctx.createAnalyser();
  meter.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(meter);
  const recorder = new MediaRecorder(stream);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => chunks.push(e.data);
  const started = performance.now();
  let spoke = false;
  let quietSince = 0;
  let floor = 0.01;
  const samples = new Float32Array(meter.fftSize);
  const timer = setInterval(() => {
    meter.getFloatTimeDomainData(samples);
    const level = Math.sqrt(samples.reduce((n, v) => n + v * v, 0) / samples.length);
    onLevel(Math.min(1, level * 8));
    const now = performance.now();
    if (now - started < 250) floor = Math.max(0.006, Math.min(0.03, level * 1.5));
    if (level > floor * 2) {
      spoke = true;
      quietSince = 0;
    } else quietSince ||= now;
    const silence = spoke ? 1100 : 6000;
    if ((quietSince && now - quietSince > silence) || now - started > limit * 1000) stop();
  }, 50);
  const stop = () => {
    if (recorder.state === 'recording') recorder.stop();
  };
  const done = new Promise<Float32Array | null>((resolve) => {
    recorder.onstop = async () => {
      clearInterval(timer);
      onLevel(0);
      stream.getTracks().forEach((t) => t.stop());
      try {
        const buffer = await ctx.decodeAudioData(await new Blob(chunks).arrayBuffer());
        const mono = buffer.getChannelData(0);
        resolve(spoke ? await resample(mono, buffer.sampleRate, 16_000) : null);
      } catch {
        resolve(null);
      } finally {
        ctx.close();
      }
    };
  });
  recorder.start();
  return { stop, done };
}

// ---- Effects ---------------------------------------------------------------

let fx: AudioContext | null = null;
export const effects = { on: true };

function tone(freq: number, at: number, length: number, volume = 0.08): void {
  fx ??= new AudioContext();
  const o = fx.createOscillator();
  const g = fx.createGain();
  o.type = 'triangle';
  o.frequency.value = freq;
  const t = fx.currentTime + at;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(volume, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + length);
  o.connect(g).connect(fx.destination);
  o.start(t);
  o.stop(t + length);
}

export function chime(kind: 'right' | 'wrong' | 'win'): void {
  if (!effects.on) return;
  if (kind === 'right') [659, 988].forEach((f, i) => tone(f, i * 0.08, 0.25));
  else if (kind === 'wrong') tone(196, 0, 0.3, 0.06);
  else [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.11, 0.5));
}
