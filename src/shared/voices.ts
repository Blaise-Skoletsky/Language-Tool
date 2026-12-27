import type { InferenceSession, Tensor } from 'onnxruntime-common';

// The computer voices for every language that Kokoro does not speak. Both run on this computer.
//   Piper: one small voice per language (about 65 MB). It is given phonetic symbols from espeak-ng,
//   so the app decides how a word sounds.
//   Supertonic 3: one model for 31 languages (about 400 MB, downloaded once for all). It reads plain text.
// Nothing here loads files itself, so it can be tried outside the app too.

/** Both are fixed to one version, because a newer voice may need other symbols. */
export const PIPER = 'rhasspy/piper-voices/resolve/6992629d6fdfcf57cbf19cae34e747a532a390f6';
export const SUPERTONIC = 'Supertone/supertonic-3/resolve/3cadd1ee6394adea1bd021217a0e650ede09a323';

export type Voice =
  /** The names are tried in turn if the first take is misheard. */
  | { engine: 'kokoro'; model: string; names: string[]; espeak: string }
  | { engine: 'piper'; path: string }
  | { engine: 'supertonic'; reads: string; names: string[] };

const KOKORO = 'onnx-community/Kokoro-82M-v1.0-ONNX';
const kokoro = (espeak: string, ...names: string[]): Voice => ({ engine: 'kokoro', model: KOKORO, names, espeak });
const piper = (name: string): Voice => {
  const [place, speaker, quality] = name.split('-');
  return { engine: 'piper', path: `${place.split('_')[0]}/${place}/${speaker}/${quality}/${name}` };
};

/**
 * The computer voice of each language. Supertonic is used where it can be: when speech recognition listened
 * to common words from both, it understood Supertonic far more often than Piper (Czech 10 of 12 against 5).
 */
export const VOICES: Record<string, Voice | undefined> = {
  zh: { engine: 'kokoro', model: 'onnx-community/Kokoro-82M-v1.1-zh-ONNX', names: ['zf_001', 'zm_010'], espeak: '' },
  en: kokoro('en-us', 'af_heart', 'am_michael'),
  es: kokoro('es', 'ef_dora', 'em_alex'),
  fr: kokoro('fr', 'ff_siwis'),
  hi: kokoro('hi', 'hf_alpha', 'hm_omega'),
  it: kokoro('it', 'if_sara', 'im_nicola'),
  pt: kokoro('pt-br', 'pf_dora', 'pm_alex'),
  ...Object.fromEntries('ar bg cs da de el et fi hr hu id ja ko lt lv nl pl ro ru sk sl sv tr uk vi'.split(' ')
    .map((code): [string, Voice] => [code, { engine: 'supertonic', reads: code, names: ['F1', 'M1'] }])),
  // Bosnian is read as Croatian, which has the same sounds and spelling.
  bs: { engine: 'supertonic', reads: 'hr', names: ['F1', 'M1'] },
  af: piper('af_ZA-google-medium'),
  bn: piper('bn_BD-google-medium'),
  ca: piper('ca_ES-upc_ona-medium'),
  cy: piper('cy_GB-bu_tts-medium'),
  eu: piper('eu_ES-maider-medium'),
  fa: piper('fa_IR-ganji-medium'),
  gu: piper('gu_IN-google-medium'),
  hy: piper('hy_AM-gor-medium'),
  is: piper('is_IS-ugla-medium'),
  ka: piper('ka_GE-natia-medium'),
  kk: piper('kk_KZ-issai-high'),
  kn: piper('kn_IN-google-medium'),
  lb: piper('lb_LU-marylux-medium'),
  ml: piper('ml_IN-meera-medium'),
  mr: piper('mr_IN-google-medium'),
  ne: piper('ne_NP-chitwan-medium'),
  no: piper('no_NO-talesyntese-medium'),
  si: piper('si_LK-google-medium'),
  sq: piper('sq_AL-edon-medium'),
  sr: piper('sr_RS-serbski_institut-medium'),
  sw: piper('sw_CD-lanfrica-medium'),
  ta: piper('ta_IN-google-medium'),
  te: piper('te_IN-padmavathi-medium'),
  tt: piper('tt_RU-issai_female-medium'),
  ur: piper('ur_PK-aegis_female-medium'),
};

/** Languages without a voice here for which Windows offers a free one. */
export const WINDOWS_VOICES = new Set(['he', 'ms', 'th', 'yue']);

/** How many times a voice may try before the app says it could not confirm the sound. */
export const takes = (v: Voice): number => (v.engine === 'piper' ? 2 : v.names.length);

/** Download size in MB, without speech recognition. */
export const voiceSize = (code: string): number => ({ kokoro: 95, piper: 65, supertonic: 400, none: 0 })[VOICES[code]?.engine ?? 'none'];

export interface Ort {
  Tensor: typeof Tensor;
}

export interface Spoken {
  data: Float32Array;
  rate: number;
}

// ---- Piper -----------------------------------------------------------------

export interface PiperConfig {
  audio: { sample_rate: number };
  espeak: { voice: string };
  inference: { noise_scale: number; length_scale: number; noise_w: number };
  num_speakers: number;
  phoneme_id_map: Record<string, number[]>;
}

/** Turns phonetic symbols into the numbers a Piper voice reads. A symbol that it never learned is left out. */
export function piperIds(phonemes: string, map: Record<string, number[]>): number[] {
  const ids = [...map['^'], ...map._];
  for (const symbol of phonemes.normalize('NFD')) if (map[symbol]) ids.push(...map[symbol], ...map._);
  return [...ids, ...map.$];
}

export async function speakPiper(ort: Ort, net: InferenceSession, config: PiperConfig, phonemes: string, take = 0): Promise<Spoken> {
  const ids = piperIds(phonemes, config.phoneme_id_map);
  const { noise_scale, length_scale, noise_w } = config.inference;
  // A second take is slower and steadier.
  const calm = take ? 0.5 : 1;
  const feeds: Record<string, Tensor> = {
    input: new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
    input_lengths: new ort.Tensor('int64', BigInt64Array.of(BigInt(ids.length)), [1]),
    scales: new ort.Tensor('float32', Float32Array.of(noise_scale * calm, length_scale * (take ? 1.2 : 1), noise_w * calm), [3]),
  };
  if (config.num_speakers > 1) feeds.sid = new ort.Tensor('int64', BigInt64Array.of(0n), [1]);
  const out = await net.run(feeds);
  return { data: out[net.outputNames[0]].data as Float32Array, rate: config.audio.sample_rate };
}

// ---- Supertonic ------------------------------------------------------------

export interface Supertonic {
  duration: InferenceSession;
  text: InferenceSession;
  estimator: InferenceSession;
  vocoder: InferenceSession;
  /** The number of each character, by its Unicode position. -1 for characters it never learned. */
  indexer: number[];
  config: { ae: { sample_rate: number; base_chunk_size: number }; ttl: { chunk_compress_factor: number; latent_dim: number } };
}

interface StyleTensor {
  data: number[][][];
  dims: number[];
}
export interface SupertonicStyle {
  style_ttl: StyleTensor;
  style_dp: StyleTensor;
}

const STEPS = 8;

/** The text as Supertonic was trained to read it, following the preparation in its own example code (MIT). */
export function supertonicText(text: string, lang: string): string {
  let s = text.normalize('NFKD').replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/[–‑—]/g, '-').replace(/[“”«»„]/g, '"').replace(/[‘’´`]/g, "'").replace(/[_[\]|/#→←]/g, ' ').replace(/[♥☆♡©\\]/g, '')
    .replace(/ +([,.!?;:])/g, '$1').replace(/\s+/g, ' ').trim();
  if (!/[.!?;:,'")\]}…。」』】〉》›»]$/.test(s)) s += '.';
  return `<${lang}>${s}</${lang}>`;
}

function gaussian(): number {
  return Math.sqrt(-2 * Math.log(Math.max(1e-4, Math.random()))) * Math.cos(2 * Math.PI * Math.random());
}

export async function speakSupertonic(ort: Ort, m: Supertonic, style: SupertonicStyle, text: string, lang: string): Promise<Spoken> {
  const floats = (data: Float32Array, dims: number[]) => new ort.Tensor('float32', data, dims);
  const ids = [...supertonicText(text, lang)].map((c) => m.indexer[c.codePointAt(0)!] ?? -1).filter((i) => i >= 0);
  const text_ids = new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]);
  const text_mask = floats(new Float32Array(ids.length).fill(1), [1, 1, ids.length]);
  const part = (t: StyleTensor) => floats(Float32Array.from(t.data.flat(2)), t.dims);
  const style_ttl = part(style.style_ttl);
  const { duration } = await m.duration.run({ text_ids, style_dp: part(style.style_dp), text_mask });
  const { text_emb } = await m.text.run({ text_ids, style_ttl, text_mask });

  const { sample_rate: rate, base_chunk_size } = m.config.ae;
  const samples = Math.floor((duration.data as Float32Array)[0] * rate);
  const length = Math.max(1, Math.ceil(samples / (base_chunk_size * m.config.ttl.chunk_compress_factor)));
  const depth = m.config.ttl.latent_dim * m.config.ttl.chunk_compress_factor;
  const latent_mask = floats(new Float32Array(length).fill(1), [1, 1, length]);
  let latent: Tensor = floats(Float32Array.from({ length: depth * length }, gaussian), [1, depth, length]);
  for (let step = 0; step < STEPS; step++) {
    const out = await m.estimator.run({
      noisy_latent: latent, text_emb, style_ttl, latent_mask, text_mask,
      current_step: floats(Float32Array.of(step), [1]), total_step: floats(Float32Array.of(STEPS), [1]),
    });
    latent = out.denoised_latent;
  }
  const { wav_tts } = await m.vocoder.run({ latent });
  return { data: (wav_tts.data as Float32Array).slice(0, samples), rate };
}
