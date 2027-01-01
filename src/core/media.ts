import { createHash } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { convert, pinyin } from '../shared/pinyin.ts';
import { Db, UserError } from './db.ts';
import { languageInfo } from './languages.ts';
import { syncSkills } from './scheduler.ts';
import { findWord, getLanguage, getWord } from './words.ts';
import type { Language, Word } from './types.ts';

const SOUND: Record<string, string> = {
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav',
  '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.webm': 'audio/webm', '.3gp': 'audio/3gpp',
};
const IMAGE: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp' };
const MAX_BYTES = 4_000_000;
const AGENT = 'LanguageTool/0.1 (personal vocabulary app)';

interface Credit {
  kind: 'person' | 'deck' | 'own';
  author?: string;
  license?: string;
  source?: string;
}

export function mediaPath(db: Db, file: string): string {
  return join(db.dir, 'media', file);
}

/** Stores a sound or picture under its hash, so the same file is kept once. Returns null for other file types. */
export function saveMedia(db: Db, data: Uint8Array, name: string, credit: Credit): number | null {
  const ext = extname(name).toLowerCase();
  const mime = SOUND[ext] ?? IMAGE[ext];
  if (!mime || !data.length) return null;
  const file = createHash('sha1').update(data).digest('hex') + ext;
  const known = db.get('SELECT id FROM media WHERE file = ?', file);
  if (known) return known.id;
  const path = mediaPath(db, file);
  if (!existsSync(path)) writeFileSync(path, data);
  return db.run(
    'INSERT INTO media (file, mime, kind, author, license, source) VALUES (?, ?, ?, ?, ?, ?)',
    file, mime, credit.kind, credit.author ?? '', credit.license ?? '', credit.source ?? '',
  ).id;
}

export interface Found {
  url: string;
  name: string;
  author: string;
  license: string;
  source: string;
}

/** The recording site asked us to slow down, or could not be reached. The word is tried again later. */
class TryLater extends Error {}

async function get(url: string | URL): Promise<Response> {
  try {
    return await fetch(url, { headers: { 'User-Agent': AGENT }, signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new TryLater();
  }
}

/** The list in a reply from Commons. Its search can answer "200 OK" with an error inside, which must not count as "nothing found". */
export function readCommons(body: any, list: 'search' | 'pages'): any[] {
  if (body?.error || !body) throw new TryLater();
  return body.query?.[list] ?? [];
}

let commonsTurn: Promise<unknown> = Promise.resolve();

/** Asks Commons one question at a time with a pause between them, and tries twice more when it is busy. */
function askCommons(query: Record<string, string>, list: 'search' | 'pages'): Promise<any[]> {
  const params = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', ...query });
  const ask = async () => {
    for (let pause = 4000; ; pause *= 2) {
      try {
        const res = await get(`${COMMONS}?${params}`);
        if (!res.ok) throw new TryLater();
        return readCommons(await res.json(), list);
      } catch (e) {
        if (pause > 8000) throw e instanceof TryLater ? e : new TryLater();
      }
      await sleep(pause);
    }
  };
  const answer = commonsTurn.then(ask);
  commonsTurn = answer.catch(() => {}).then(() => sleep(1000));
  return answer;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const same = (s: string) => s.normalize('NFC').toLocaleLowerCase().replace(/[_\s]+/g, ' ').trim();

/**
 * Checks that a Commons file name is a recording of exactly this word. The
 * names look like "LL-Q150 (fra)-Speaker-chien.wav" or "De-Hund.ogg".
 */
export function isRecordingOf(title: string, spellings: string[], code: string, iso3: string): boolean {
  const name = title.replace(/^File:/, '').replace(/\.\w+$/, '');
  const want = new Set(spellings.map(same));
  const lingua = name.match(/^LL-Q\d+ \((\w+)\)-(.+)$/);
  if (lingua) return lingua[1] === iso3 && [...want].some((w) => same(lingua[2]).endsWith(`-${w}`));
  const wiki = name.match(/^([A-Za-z]{2,3})((?:-[a-z]{2,3})?)-(.+)$/);
  if (!wiki || ![code, iso3].includes(wiki[1].toLowerCase())) return false;
  // "Zh-yue-", "Zh-nan-" and the like are other Chinese languages, not Mandarin.
  if (code === 'zh' && !['', '-cn'].includes(wiki[2].toLowerCase())) return false;
  return want.has(same(wiki[3])) || want.has(same(`${wiki[2].slice(1)}${wiki[2] ? '-' : ''}${wiki[3]}`));
}

const severalReadings = (term: string) => [...term].length === 1 && pinyin(term, { multiple: true, type: 'array' }).length > 1;

export async function searchCommons(term: string, code: string, reading: string): Promise<Found | null> {
  const iso3 = languageInfo(code)?.iso3;
  if (!iso3) return null;
  let spellings = [term];
  // A character with several readings is only safe to look up by its reading, since the file could be any of them.
  if (code === 'zh') spellings = severalReadings(term) ? [reading].filter(Boolean) : [term, pinyin(term, { separator: '' }), pinyin(term)];
  else if (reading) spellings.push(reading);
  for (const spelling of new Set(spellings)) {
    // Commons search has no brackets, so each spelling is its own question.
    const titles = await askCommons({
      list: 'search', srnamespace: '6', srlimit: '200', srprop: '', srsearch: `intitle:"${spelling.replace(/["\\]/g, ' ')}" filetype:audio`,
    }, 'search');
    const fitting = titles.map((t) => String(t.title)).filter((t) => isRecordingOf(t, spellings, code, iso3)).slice(0, 5);
    if (!fitting.length) continue;
    const files = await askCommons({
      titles: fitting.join('|'), prop: 'imageinfo', iiprop: 'url|size|extmetadata', iiextmetadatafilter: 'Artist|LicenseShortName',
    }, 'pages');
    const hit = files.find((p) => p.imageinfo?.[0]?.size < MAX_BYTES);
    if (!hit) continue;
    const info = hit.imageinfo[0];
    const meta = (key: string) => text(info.extmetadata?.[key]?.value);
    return { url: info.url, name: hit.title, author: meta('Artist').slice(0, 120), license: meta('LicenseShortName'), source: info.descriptionurl };
  }
  return null;
}

/** Mandarin recordings by Yue Tan (words) and Chen Wang (syllables), from the audio-cmn collection. */
async function searchMandarin(term: string, reading: string): Promise<Found | null> {
  const base = 'https://raw.githubusercontent.com/hugolpz/audio-cmn/master/64k';
  const tries: { url: string; author: string }[] = [];
  // A lone character with several readings gets its exact syllable. The word recording might be another reading.
  if (!severalReadings(term)) tries.push({ url: `${base}/hsk/cmn-${encodeURIComponent(term)}.mp3`, author: 'Yue Tan' });
  if ([...term].length === 1) {
    // The reading on the card decides, because characters such as 长 have two.
    const syllable = convert(reading || pinyin(term), { format: 'symbolToNum' }).replace('ü', 'v');
    if (/^[a-z]+[1-4]$/.test(syllable)) tries.push({ url: `${base}/syllabs/cmn-${syllable}.mp3`, author: 'Chen Wang' });
  }
  for (const t of tries) {
    const res = await get(t.url);
    await res.body?.cancel();
    if (res.ok) return { ...t, name: 'word.mp3', license: 'CC BY-SA 4.0', source: 'https://github.com/hugolpz/audio-cmn' };
    if (res.status !== 404) throw new TryLater();
  }
  return null;
}

const COMMONS = 'https://commons.wikimedia.org/w/api.php';

export interface Tatoeba {
  text: string;
  translation: string;
  audio: { url: string; author: string; license: string; source: string } | null;
}

/** Finds sentences that contain a word, with recordings by volunteer speakers where their licence allows reuse. */
export async function searchSentences(term: string, iso3: string, nativeIso3: string, longest: number): Promise<Tatoeba[]> {
  const params = new URLSearchParams({
    lang: iso3, q: `"${term.replace(/["\\]/g, ' ')}"`, word_count: `3-${longest}`, 'trans:lang': nativeIso3, 'showtrans:lang': nativeIso3,
    include: 'audios', is_unapproved: 'no', sort: 'relevance', limit: '30',
  });
  const res = await get(`https://api.tatoeba.org/v1/sentences?${params}`);
  if (!res.ok) throw new TryLater();
  return readTatoeba(await res.json(), iso3);
}

const RUDE = /\b(bitch|fuck\w*|shit\w*|whore|slut|asshole|bastard|cunt|dick|rape\w*|suicide|kill(ed|s)? (him|her|my|your)self)\b/i;

export function readTatoeba(body: any, iso3: string): Tatoeba[] {
  return (body?.data ?? []).flatMap((s: any) => {
    const translations = (s.translations ?? []).flat();
    const translation = (translations.find((t: any) => t?.is_direct) ?? translations[0])?.text;
    if (!s.text || !translation || RUDE.test(translation)) return [];
    // An empty licence means the speaker did not allow use outside Tatoeba.
    const audio = (s.audios ?? []).find((a: any) => String(a.license ?? '').trim());
    return [{
      text: s.text, translation,
      audio: audio
        ? { url: `https://api.tatoeba.org/v1/audios/${Number(audio.id)}/file`, author: String(audio.author ?? 'Tatoeba speaker'), license: audio.license, source: `https://tatoeba.org/sentences/show/${iso3 && Number(s.id)}` }
        : null,
    }];
  });
}

const inFlight = new Map<number, Promise<Word>>();

/** Finds and stores a recording of a real person for a word that has none. */
export function ensureAudio(db: Db, wordId: number, now = Date.now()): Promise<Word> {
  const running = inFlight.get(wordId);
  if (running) return running;
  const job = find(db, wordId, now).finally(() => inFlight.delete(wordId));
  inFlight.set(wordId, job);
  return job;
}

async function find(db: Db, wordId: number, now: number): Promise<Word> {
  const word = getWord(db, wordId);
  const row = db.get('SELECT audio_checked, audio_hint FROM words WHERE id = ?', wordId)!;
  if (word.audio || now - row.audio_checked < 30 * 86_400_000) return word;
  const { code } = getLanguage(db, word.langId);
  try {
    let found: Found | null = null;
    if (row.audio_hint) found = JSON.parse(row.audio_hint);
    else if (word.kind === 'word' && code) found = (code === 'zh' ? await searchMandarin(word.term, word.reading) : null) ?? (await searchCommons(word.term, code, word.reading));
    let media: number | null = null;
    if (found) {
      const res = await get(found.url);
      if (!res.ok) throw new TryLater();
      const data = new Uint8Array(await res.arrayBuffer());
      const name = extname(new URL(found.url).pathname) ? new URL(found.url).pathname : 'recording.mp3';
      if (data.length < MAX_BYTES) media = saveMedia(db, data, name, { kind: 'person', ...found });
    }
    db.run('UPDATE words SET audio_id = COALESCE(audio_id, ?), audio_checked = ? WHERE id = ? AND term = ?', media, now, wordId, word.term);
    if (media) syncSkills(db, wordId, now);
  } catch (e) {
    if (!(e instanceof TryLater)) throw e;
  }
  return getWord(db, wordId);
}

/** Finds a person's recording of any single word, for hovering over text. Remembers when there is none. */
export async function findRecording(db: Db, lang: Language, text: string): Promise<string | null> {
  const word = findWord(db, lang, text);
  if (word?.audio) return word.audio.url;
  if (!lang.code || !text || [...text].length > 24 || /\s/.test(text)) return null;
  const key = `person:${lang.code}`;
  const seen = db.get('SELECT file FROM clips WHERE lang = ? AND text = ?', key, text);
  if (seen) return seen.file || null;
  try {
    const found = (lang.code === 'zh' ? await searchMandarin(text, '') : null) ?? (await searchCommons(text, lang.code, ''));
    let url = '';
    if (found) {
      const res = await get(found.url);
      if (!res.ok) return null;
      const media = saveMedia(db, new Uint8Array(await res.arrayBuffer()), new URL(found.url).pathname, { kind: 'person', ...found });
      if (media) url = `/api/media/${media}`;
    }
    db.run('INSERT OR REPLACE INTO clips VALUES (?, ?, ?, 1)', key, text, url);
    return url || null;
  } catch (e) {
    if (e instanceof TryLater) return null;
    throw e;
  }
}

export interface PictureChoice {
  thumb: string;
  author: string;
  license: string;
  source: string;
}

/** Looks for freely licensed photos on Wikimedia Commons. */
export async function searchPictures(query: string): Promise<PictureChoice[]> {
  const pages = await askCommons({
    generator: 'search', gsrnamespace: '6', gsrlimit: '12',
    gsrsearch: `${query.replace(/[:"\\]/g, ' ').slice(0, 100)} filetype:bitmap`,
    prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: '480', iiextmetadatafilter: 'Artist|LicenseShortName',
  }, 'pages').catch(() => {
    throw new UserError('Wikimedia Commons is busy. Try again in a minute.', 503);
  });
  return pages
    .sort((a, b) => a.index - b.index)
    .map((p) => p.imageinfo?.[0])
    .filter((i) => i?.thumburl)
    .map((i) => ({
      thumb: i.thumburl, author: text(i.extmetadata?.Artist?.value).slice(0, 120), license: text(i.extmetadata?.LicenseShortName?.value), source: i.descriptionurl,
    }));
}

const text = (html: unknown) => String(html ?? '').replace(/<[^>]+>/g, '').trim();

export async function fetchPicture(address: string): Promise<Uint8Array> {
  const url = URL.parse(address, COMMONS);
  if (!url || url.protocol !== 'https:' || !url.hostname.endsWith('.wikimedia.org')) throw new UserError('That picture cannot be used.');
  const res = await get(url);
  if (!res.ok) throw new UserError('That picture could not be downloaded. Try another one.', 502);
  return new Uint8Array(await res.arrayBuffer());
}

export async function setPicture(db: Db, wordId: number, choice: PictureChoice): Promise<Word> {
  const media = saveMedia(db, await fetchPicture(choice.thumb), new URL(choice.thumb, COMMONS).pathname, { kind: 'person', ...choice });
  return attachPicture(db, wordId, media);
}

export function attachPicture(db: Db, wordId: number, media: number | null): Word {
  db.run('UPDATE words SET picture_id = ?, picture_checked = ?, emoji = CASE WHEN ? IS NULL THEN \'\' ELSE emoji END WHERE id = ?', media, Date.now(), media, wordId);
  syncSkills(db, wordId);
  return getWord(db, wordId);
}

const ODD_PHOTO = /damag|wreck|crash|fire|dead|accident|destroy|ruin|map|logo|diagram|chart|flag|stamp|poster|sign\b|war\b/i;

/** Puts photos first whose file name says little more than what was asked for. The others often show something special. */
export function plainest(found: PictureChoice[], query: string): PictureChoice[] {
  const asked = same(query).split(' ');
  const cost = (p: PictureChoice) => {
    const name = same(decodeURIComponent(p.source.split('File:').at(-1) ?? '').replace(/\.\w+$/, '').replace(/[^\p{L}]+/gu, ' ')).split(' ');
    const hit = asked.filter((a) => name.some((n) => n.startsWith(a.slice(0, Math.max(3, a.length - 1))))).length / asked.length;
    return (1 - hit) * 6 + (name.length - asked.length) * 0.4 + (ODD_PHOTO.test(name.join(' ')) ? 8 : 0);
  };
  return found.map((p, i) => ({ p, c: cost(p) + i * 0.15 })).sort((a, b) => a.c - b.c).map((x) => x.p);
}

async function ensurePicture(db: Db, wordId: number): Promise<void> {
  const w = db.get('SELECT picture_id, picture_query, picture_checked FROM words WHERE id = ?', wordId);
  if (!w || w.picture_id || !w.picture_query || w.picture_checked) return;
  try {
    const [first] = plainest(await searchPictures(w.picture_query), w.picture_query);
    if (first) await setPicture(db, wordId, first);
    else db.run('UPDATE words SET picture_checked = ? WHERE id = ?', Date.now(), wordId);
  } catch (e) {
    if (!(e instanceof TryLater || e instanceof UserError)) throw e;
  }
}

/** Tries again for words whose recording could not be fetched earlier, because the site was busy or the computer offline. */
export function retryMedia(db: Db, langId: number): void {
  queueMedia(db, db.all("SELECT id FROM words WHERE lang_id = ? AND kind = 'word' AND assumed = 0 AND audio_id IS NULL AND audio_checked = 0 ORDER BY started DESC LIMIT 15", langId).map((r) => r.id));
}

let queue: Promise<void> = Promise.resolve();

/** Fetches recordings and pictures for new words one at a time in the background. */
export function queueMedia(db: Db, wordIds: number[]): void {
  queue = queue.then(async () => {
    for (const id of wordIds) {
      if (db.closed) return;
      try {
        await ensureAudio(db, id);
        await ensurePicture(db, id);
      } catch {
        // The word was deleted while it waited. Carry on with the rest.
      }
      await new Promise((r) => setTimeout(r, 1500).unref());
    }
  });
}
