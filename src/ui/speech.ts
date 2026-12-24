import { get, post, raw } from './api.ts';
import type { Verdict } from '../core/types.ts';

// Everything the app hears and says. A person's recording is always used when
// there is one. The computer voice fills the gaps and is always labelled.

/** Languages with a computer voice, and how many voices there are to try. */
const VOICES: Record<string, number> = { zh: 2, fr: 1, en: 2, es: 2, it: 2, pt: 2, hi: 2 };

let worker: Worker | null = null;
let next = 1;
const waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
const listeners = new Set<(p: { loaded: number; total: number }) => void>();
export const speech = { size: 'small' };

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
  const rank = (w: Work) => (w.clip === null ? 2 : wanted.has(w.clip) ? 1 : 0);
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

// ---- Playing ---------------------------------------------------------------

let playing: HTMLAudioElement | null = null;

export function stopSound(): void {
  playing?.pause();
  playing = null;
  speechSynthesis?.cancel();
}

export function play(url: string, rate = 1): Promise<void> {
  stopSound();
  const a = new Audio(url);
  a.playbackRate = rate;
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

const clips = new Map<string, Promise<Clip>>();

/** Finds or makes the sound of a text. `word` looks for a recording first. `soon` puts it ahead of the others. */
export function clip(text: string, lang: { id: number; code: string }, opts: { word?: boolean; reading?: string; soon?: boolean; early?: (c: Clip) => void } = {}): Promise<Clip> {
  const key = `${lang.code}|${text}|${opts.reading ?? ''}`;
  if (opts.soon) wanted.add(key);
  if (!clips.has(key)) {
    const p = make(text, lang, opts, key).finally(() => wanted.delete(key));
    clips.set(key, p);
    p.then((c) => c.kind === 'none' && clips.delete(key), () => clips.delete(key));
  }
  return clips.get(key)!;
}

async function make(text: string, lang: { id: number; code: string }, opts: { word?: boolean; reading?: string; early?: (c: Clip) => void }, key: string): Promise<Clip> {
  if (opts.word) {
    const { url } = await get<{ url?: string }>(`/languages/${lang.id}/say?text=${encodeURIComponent(text)}`).catch(() => ({ url: undefined }));
    if (url) return { url, kind: 'person' };
  }
  if (!VOICES[lang.code]) return { url: '', kind: systemVoice(lang.code) ? 'system' : 'none' };
  const name = opts.reading && lang.code === 'zh' && opts.word ? `${text} [${opts.reading}]` : text;
  const at = `/clip?lang=${lang.code}&text=${encodeURIComponent(name)}`;
  const kept = await raw('GET', at);
  if (kept.status === 200) return { url: URL.createObjectURL(await kept.blob()), kind: kept.headers.get('X-Verified') === '1' ? 'computer' : 'unchecked' };
  try {
    let wav: Blob | null = null;
    let good = false;
    // The app listens to its own voice. If it hears something else, it tries another voice and otherwise says so.
    for (let take = 0; take < VOICES[lang.code] && !good; take++) {
      const samples = await call<Float32Array>({ type: 'speak', text, reading: opts.word ? (opts.reading ?? '') : '', lang: lang.code, take }, key);
      const attempt = toWav(samples, 24_000);
      wav ??= attempt;
      if (!take) opts.early?.({ url: URL.createObjectURL(attempt), kind: 'checking' });
      const heard = await hear(await resample(samples, 24_000, 16_000), lang.code, key);
      const { verdict } = await post<{ verdict: Verdict }>('/compare', { heard, text, lang: lang.code, tones: true });
      good = verdict === 'correct';
      if (good) wav = attempt;
    }
    await raw('PUT', `${at}&verified=${good ? 1 : 0}`, wav!);
    return { url: URL.createObjectURL(wav!), kind: good ? 'computer' : 'unchecked' };
  } catch {
    return { url: '', kind: systemVoice(lang.code) ? 'system' : 'none' };
  }
}

function systemVoice(code: string): SpeechSynthesisVoice | undefined {
  return speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith(code === 'yue' ? 'zh-hk' : code));
}

let turn = 0;

/**
 * Says a text. A later call wins over an earlier one that is still being prepared.
 * With `onKind`, for live conversation, a new computer voice is played while it is still being checked.
 */
export async function say(text: string, lang: { id: number; code: string }, opts: { word?: boolean; reading?: string; url?: string; rate?: number; onKind?: (k: VoiceKind) => void } = {}): Promise<VoiceKind> {
  const mine = ++turn;
  stopSound();
  if (opts.url) {
    await play(opts.url, opts.rate);
    return 'person';
  }
  let started: Promise<void> | null = null;
  const early = opts.onKind && ((c: Clip) => {
    if (mine !== turn) return;
    opts.onKind!(c.kind);
    started = play(c.url, opts.rate);
  });
  const c = await clip(text, lang, { ...opts, soon: true, early });
  opts.onKind?.(c.kind);
  if (started) {
    await started;
    return c.kind;
  }
  if (mine !== turn) return c.kind;
  if (c.url) await play(c.url, opts.rate);
  else if (c.kind === 'system') {
    const u = new SpeechSynthesisUtterance(text);
    u.voice = systemVoice(lang.code) ?? null;
    u.lang = u.voice?.lang ?? lang.code;
    u.rate = (opts.rate ?? 1) * 0.9;
    await new Promise<void>((r) => {
      u.onend = u.onerror = () => r();
      speechSynthesis.speak(u);
    });
  }
  return c.kind;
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
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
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
