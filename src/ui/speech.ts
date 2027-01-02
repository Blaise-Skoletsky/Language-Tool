import { get, post, raw } from './api.ts';
import type { Expected, Verdict } from '../core/types.ts';
import tap from './tap.js?url';
import { takes, VOICES, type Spoken } from '../shared/voices.ts';

// Everything the app hears and says. A person's recording is always used when
// there is one. The computer voice fills the gaps and is always labelled.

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

// A worker does one job at a time. What the learner is waiting for goes ahead of sounds prepared for later.
interface Work {
  message: Record<string, unknown>;
  /** The clip this belongs to, or null for something the learner just did. */
  clip: string | null;
  id: number;
}
/** One worker hears and the other speaks, because a long sentence takes seconds to make. */
interface Desk {
  worker: Worker | null;
  line: Work[];
  busy: boolean;
  loaded: { loaded: number; total: number };
}
const desk = (): Desk => ({ worker: null, line: [], busy: false, loaded: { loaded: 0, total: 0 } });
const ears = desk();
const mouth = desk();
const wanted = new Set<string>();
/** True while the learner speaks. No sounds are started then, so the whole processor is free for the answer. */
let live = false;

function advance(d: Desk): void {
  if (d.busy || !d.line.length) return;
  const rank = (w: Work) => (w.clip === null ? 2 : wanted.has(w.clip) ? 1 : 0);
  const work = d.line.reduce((best, w) => (rank(w) > rank(best) ? w : best));
  if (live && work.clip !== null) return;
  d.line.splice(d.line.indexOf(work), 1);
  d.busy = true;
  d.worker ??= startWorker(d);
  d.worker.postMessage({ ...work.message, id: work.id });
}

function setLive(on: boolean): void {
  live = on;
  if (!on) [ears, mouth].forEach(advance);
}

function startWorker(d: Desk): Worker {
  const w = new Worker(new URL('./speech.worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = ({ data }) => {
    if (data.progress) {
      d.loaded = data.progress;
      const sum = { loaded: ears.loaded.loaded + mouth.loaded.loaded, total: ears.loaded.total + mouth.loaded.total };
      return listeners.forEach((f) => f(sum));
    }
    const job = waiting.get(data.id);
    waiting.delete(data.id);
    d.busy = false;
    if (data.error) job?.reject(new Error(data.error));
    else job?.resolve(data.result);
    // The next step of the same clip is added first, so it can keep its place.
    setTimeout(() => advance(d));
  };
  w.onerror = () => {
    waiting.forEach((j) => j.reject(new Error('worker')));
    waiting.clear();
    for (const one of [ears, mouth]) {
      one.worker?.terminate();
      Object.assign(one, desk());
    }
  };
  return w;
}

function call<T>(d: Desk, message: Record<string, unknown>, clip: string | null = null): Promise<T> {
  const id = next++;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    d.line.push({ message, clip, id });
    advance(d);
  });
}

export function onDownload(f: (p: { loaded: number; total: number }) => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

/** Downloads the speech models ahead of time. They stay on this computer. */
export const prepareSpeech = (lang: string) => Promise.all([call(ears, { type: 'prepare', size: speech.size }), call(mouth, { type: 'voice', lang })]);

const hear = (audio: Float32Array, lang: string, room: 'word' | 'text', clip: string | null = null) => call<string>(ears, { type: 'hear', audio, lang, room, size: speech.size }, clip);

/** Gets ready for an answer: loads the recognition if it was downloaded, and weighs the words it will be compared with. */
export function getReady(lang: string, { want, others }: Expected = { want: [], others: [] }): void {
  if (Object.keys(localStorage).some((k) => k.startsWith('speech-') && k.endsWith(`-${speech.size}`) && localStorage.getItem(k) === 'true')) {
    call(ears, { type: 'ready', lang, size: speech.size, words: [...want, ...others] }).catch(() => {});
  }
}

// ---- Playing ---------------------------------------------------------------

let playing: HTMLAudioElement | null = null;
let paced = false;

export function stopSound(): void {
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
  return new Promise((resolve) => {
    a.onended = a.onerror = a.onpause = () => resolve();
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
  const at = `/clip?lang=${lang.code}&text=${encodeURIComponent(name)}`;
  const kept = await raw('GET', at);
  if (kept.status === 200) {
    const wav = await kept.blob();
    const good = kept.headers.get('X-Verified') === '1';
    // Up to version 0.7 the Chinese voice often saved silence. Those are made again.
    if (good || new Uint8Array(await wav.arrayBuffer(), 44).some((b) => b)) return { url: URL.createObjectURL(wav), kind: good ? 'computer' : 'unchecked' };
  }
  try {
    let wav: Blob | null = null;
    let good = false;
    // The app listens to its own voice. If it hears something else, it tries another voice and otherwise says so.
    for (let take = 0; take < takes(voice) && !good; take++) {
      const { data, rate } = await call<Spoken>(mouth, { type: 'speak', text, reading: opts.word ? (opts.reading ?? '') : '', lang: lang.code, take }, key);
      const samples = trim(data, rate);
      const attempt = toWav(samples, rate);
      wav ??= attempt;
      if (!take) opts.early?.({ url: URL.createObjectURL(attempt), kind: 'checking' });
      const heard = await hear(await resample(samples, rate, 16_000), lang.code, 'text', key);
      const { verdict } = await post<{ verdict: Verdict }>('/compare', { heard, text, lang: lang.code, tones: true });
      good = verdict === 'correct';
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
/** Gets the recording so far at a short pause, and ends it there by answering true. `still` says whether nothing was said since. */
type OnPause = (audio: Float32Array, still: () => boolean) => Promise<boolean>;

const RATE = 16_000;

/**
 * Records until the speaker goes quiet, `stop` is called or `limit` seconds pass. Resolves to null if nobody spoke.
 * `onPause` is called once it has been quiet for `pause` milliseconds.
 */
export async function record(onLevel: (level: number) => void, limit = 12, pause = 600, onPause?: OnPause): Promise<Take> {
  stopSound();
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
  const ctx = new AudioContext({ sampleRate: RATE });
  const end = () => {
    stream.getTracks().forEach((t) => t.stop());
    ctx.close();
  };
  try {
    await ctx.audioWorklet.addModule(tap);
  } catch (e) {
    end();
    throw e;
  }
  const node = new AudioWorkletNode(ctx, 'tap', { channelCount: 1, channelCountMode: 'explicit' });
  const chunks: Float32Array[] = [];
  const all = () => {
    const out = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.length;
    }
    return out;
  };
  let stop = () => {};
  const done = new Promise<Float32Array | null>((resolve) => {
    let spoke = false;
    let over = false;
    let quiet = 0; // Milliseconds since the last sound.
    let time = 0;
    let asked = false;
    let sounds = 0;
    let floor = 0.01;
    stop = () => {
      if (over) return;
      over = true;
      onLevel(0);
      end();
      resolve(spoke ? all() : null);
    };
    node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
      if (over) return;
      chunks.push(data);
      const length = (data.length / RATE) * 1000;
      const level = Math.sqrt(data.reduce((n, v) => n + v * v, 0) / data.length);
      onLevel(Math.min(1, level * 8));
      if (time < 250) floor = Math.max(0.006, Math.min(0.03, level * 1.5));
      time += length;
      if (level > floor * 2) {
        spoke = true;
        sounds++;
        asked = false;
        quiet = 0;
      } else quiet += length;
      if (quiet > (spoke ? 1100 : 6000) || time > limit * 1000) return stop();
      if (spoke && !asked && quiet >= pause) {
        asked = true;
        const then = sounds;
        const still = () => sounds === then;
        // If the speaker went on in the meantime, the answer was about an unfinished recording.
        onPause?.(all(), still).then((enough) => enough && still() && stop(), () => {});
      }
    };
  });
  ctx.createMediaStreamSource(stream).connect(node);
  return { stop, done };
}

export interface Heard {
  text: string;
  /** Whether it could be one of the wanted words, which is surer than the text for a lone word. */
  fits: boolean;
}

/**
 * Records an answer and recognizes it. That starts at the first short pause, so it is mostly done when the
 * recording ends. A word that fits ends it at once. Anything else gets the usual time, in case more follows.
 */
export async function listenTo(onLevel: (level: number) => void, lang: string, expected: Promise<Expected> | null): Promise<{ stop: () => void; done: Promise<{ audio: Float32Array; heard: Promise<Heard> } | null> }> {
  async function recognize(audio: Float32Array, still: () => boolean): Promise<Heard> {
    const { want, others } = (await expected) ?? { want: [], others: [] };
    if (want.length && others.length >= 6 && (await call<boolean>(ears, { type: 'word', audio, lang, size: speech.size, want, others }))) return { text: want[0], fits: true };
    // What it sounds like is only worth the time when it does not fit, and not when the speaker has gone on.
    return { text: still() ? await hear(audio, lang, want.length ? 'word' : 'text') : '', fits: false };
  }
  const early: { heard: Promise<Heard>; still: () => boolean }[] = [];
  setLive(true);
  try {
    const take = await record(onLevel, 12, expected ? 300 : 600, (audio, still) => {
      const heard = recognize(audio, still);
      early.push({ heard, still });
      return heard.then((h) => h.fits);
    });
    const done = take.done.then((audio) => audio && { audio, heard: early.find((e) => e.still())?.heard ?? recognize(audio, () => true) });
    const free = () => setLive(false);
    done.then((answer) => answer?.heard).then(free, free);
    return { stop: take.stop, done };
  } catch (e) {
    setLive(false);
    throw e;
  }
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
