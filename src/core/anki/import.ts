import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Db, UserError } from '../db.ts';
import { saveMedia } from '../media.ts';
import { syncSkills } from '../scheduler.ts';
import type { Language, Side } from '../types.ts';
import { addWord, ensureDeck } from '../words.ts';
import { furigana, imageFile, maybeZstd, mediaNames, plain, protobuf, soundFile, unzip } from './format.ts';

export const ROLES = ['term', 'reading', 'meaning', 'example', 'exampleReading', 'exampleMeaning', 'audio', 'picture', 'notes'] as const;
export type Role = (typeof ROLES)[number];
export type Mapping = Partial<Record<Role, number>>;

interface AnkiNote {
  mid: string;
  fields: string[];
  deck: string;
  /** One entry for each card of the note that has been studied. */
  progress: Progress[];
  suspended: boolean;
}

interface Progress {
  ord: number;
  due: number;
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  last: number;
  learning: boolean;
}

interface NoteType {
  id: string;
  name: string;
  fields: string[];
  /** The question side of each card template. */
  fronts: string[];
}

export interface ParsedDeck {
  types: NoteType[];
  notes: AnkiNote[];
}

export interface Preview {
  types: { id: string; name: string; fields: string[]; count: number; samples: string[][]; mapping: Mapping }[];
  decks: string[];
  notes: number;
  studied: number;
}

const DAY = 86_400_000;

export function parseApkg(data: Uint8Array): ParsedDeck {
  let files: Record<string, Uint8Array>;
  try {
    files = unzip(data, (n) => n.startsWith('collection.'));
  } catch {
    throw new UserError('This file could not be opened. Choose an .apkg or .colpkg file exported from Anki.');
  }
  // Newer exports also hold a dummy collection.anki2 that only says "please update".
  const raw = files['collection.anki21b'] ?? files['collection.anki21'] ?? files['collection.anki2'];
  if (!raw) throw new UserError('There is no Anki collection in this file. Choose an .apkg or .colpkg file exported from Anki.');
  const dir = mkdtempSync(join(tmpdir(), 'language-tool-'));
  const path = join(dir, 'collection.db');
  let sql: DatabaseSync | undefined;
  try {
    writeFileSync(path, plainCollation(maybeZstd(raw)));
    sql = new DatabaseSync(path);
    return readCollection(sql);
  } finally {
    sql?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Newer collections use a text order that only Anki has, and SQLite refuses to
 * read their tables without it. This renames it, in place, to a built-in one of the same length.
 */
function plainCollation(data: Uint8Array): Uint8Array {
  const file = Buffer.from(data);
  for (let i = file.indexOf('COLLATE unicase'); i >= 0; i = file.indexOf('COLLATE unicase', i + 1)) file.write('nocase ', i + 8, 'latin1');
  return file;
}

function readCollection(sql: DatabaseSync): ParsedDeck {
  const tables = new Set((sql.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as any[]).map((r) => r.name));
  const big = (q: string) => {
    const s = sql.prepare(q);
    s.setReadBigInts(true);
    return s.all() as any[];
  };
  const types = new Map<string, NoteType>();
  const decks = new Map<string, string>();
  const col = sql.prepare('SELECT crt, models, decks FROM col').get() as any;
  if (tables.has('notetypes')) {
    for (const r of big('SELECT id, name FROM notetypes')) types.set(String(r.id), { id: String(r.id), name: r.name, fields: [], fronts: [] });
    for (const r of big('SELECT ntid, ord, name FROM fields')) {
      const t = types.get(String(r.ntid));
      if (t) t.fields[Number(r.ord)] = r.name;
    }
    for (const r of big('SELECT ntid, ord, config FROM templates')) {
      const t = types.get(String(r.ntid));
      const front = [...protobuf(r.config)].find(([f, v]) => f === 1 && typeof v !== 'number')?.[1] as Uint8Array | undefined;
      if (t) t.fronts[Number(r.ord)] = front ? new TextDecoder().decode(front) : '';
    }
    for (const r of big('SELECT id, name FROM decks')) decks.set(String(r.id), String(r.name).replaceAll('\x1f', '::'));
  } else {
    for (const [id, m] of Object.entries<any>(JSON.parse(col.models))) {
      types.set(id, {
        id, name: m.name, fields: [...m.flds].sort((a, b) => a.ord - b.ord).map((f) => f.name),
        fronts: [...m.tmpls].sort((a, b) => a.ord - b.ord).map((t) => t.qfmt),
      });
    }
    for (const [id, d] of Object.entries<any>(JSON.parse(col.decks))) decks.set(id, d.name);
  }

  const lastReview = new Map<string, number>();
  if (tables.has('revlog')) for (const r of big('SELECT cid, MAX(id) AS t FROM revlog GROUP BY cid')) lastReview.set(String(r.cid), Number(r.t));

  const cards = new Map<string, any[]>();
  for (const c of big('SELECT id, nid, did, odid, ord, type, queue, due, odue, ivl, factor, reps, lapses, data FROM cards ORDER BY nid, ord')) {
    const key = String(c.nid);
    if (cards.has(key)) cards.get(key)!.push(c);
    else cards.set(key, [c]);
  }
  const crt = Number(col.crt) * 1000;
  const notes: AnkiNote[] = [];
  for (const n of big('SELECT id, mid, flds FROM notes')) {
    const own = cards.get(String(n.id));
    if (!own) continue;
    const c = own[0];
    notes.push({
      mid: String(n.mid),
      fields: String(n.flds).split('\x1f'),
      deck: decks.get(String(Number(c.odid) !== 0 ? c.odid : c.did)) ?? 'Imported',
      progress: own.map((x) => progressOf(x, crt, lastReview.get(String(x.id)))).filter((p) => p !== null),
      suspended: own.every((x) => Number(x.queue) === -1),
    });
  }
  return { types: [...types.values()], notes };
}

function progressOf(c: any, crt: number, reviewed: number | undefined): Progress | null {
  const type = Number(c.type);
  if (type === 0 || Number(c.reps) === 0) return null;
  let memory: any = {};
  try {
    memory = JSON.parse(c.data || '{}');
  } catch {
    // Older add-ons stored other text here. The interval below is enough.
  }
  const rawIvl = Number(c.ivl);
  const ivl = rawIvl < 0 ? -rawIvl / 86400 : rawIvl;
  const learning = type === 1 || type === 3;
  const rawDue = Number(c.odid) !== 0 ? Number(c.odue) : Number(c.due);
  const due = rawDue > 1_000_000_000 ? rawDue * 1000 : crt + rawDue * DAY;
  const factor = Number(c.factor);
  return {
    ord: Number(c.ord), due, learning, reps: Number(c.reps), lapses: Number(c.lapses),
    stability: Math.max(0.1, memory.s ?? (learning ? Math.min(ivl, 1) : ivl)),
    difficulty: Math.min(10, Math.max(1, memory.d ?? (factor ? 5 + (2500 - factor) / 300 : 5))),
    last: reviewed ?? Math.round(due - Math.max(ivl, 0) * DAY),
  };
}

/** Which side of our card an Anki template shows, judged by the first mapped field on its front. */
export function sideOf(front: string, fields: string[], map: Mapping): Side {
  const roles: [Role, Side][] = [['term', 'written'], ['meaning', 'meaning'], ['picture', 'picture'], ['reading', 'reading'], ['audio', 'sound']];
  let best: { at: number; side: Side } | null = null;
  for (const [role, side] of roles) {
    const name = map[role] === undefined ? undefined : fields[map[role]];
    if (!name) continue;
    for (const m of front.matchAll(/\{\{([^{}]+)\}\}/g)) {
      const field = m[1].split(':').at(-1)!.trim();
      if (/^[#^/]/.test(m[1].trim()) || field !== name) continue;
      // Sound next to text gives nothing away that the text does not, so text wins.
      const at = m.index + (side === 'sound' ? 1e6 : 0);
      if (!best || at < best.at) best = { at, side };
    }
  }
  return best?.side ?? 'written';
}

const HINTS: [Role, RegExp][] = [
  ['exampleMeaning', /(sentence|example|phrase).*(mean|trans|engl|native)|(mean|trans|engl).*(sentence|example)/i],
  ['exampleReading', /(sentence|example|phrase).*(pinyin|kana|read|roman|furi|pron)|(pinyin|kana|read|furi).*(sentence|example)/i],
  ['audio', /audio|sound|recording/i],
  ['picture', /image|picture|photo/i],
  ['example', /sentence|example|phrase|context/i],
  ['reading', /pinyin|reading|kana|furigana|romaji|romani|pronunc|ipa|transliter|zhuyin|jyutping/i],
  ['meaning', /meaning|english|definition|translation|gloss|native|back|deutsch|fran[cç]ais|espa[nñ]ol/i],
  ['term', /word|term|expression|vocab|front|simplified|hanzi|kanji|character|target|headword|text|lemma/i],
  ['notes', /note|comment|extra|remark|gramm/i],
];

const SCRIPTS: Record<string, RegExp> = {
  zh: /\p{Script=Han}/u, yue: /\p{Script=Han}/u, ja: /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u,
  ko: /\p{Script=Hangul}/u, ru: /\p{Script=Cyrillic}/u, uk: /\p{Script=Cyrillic}/u, bg: /\p{Script=Cyrillic}/u,
  ar: /\p{Script=Arabic}/u, fa: /\p{Script=Arabic}/u, ur: /\p{Script=Arabic}/u, he: /\p{Script=Hebrew}/u,
  el: /\p{Script=Greek}/u, hi: /\p{Script=Devanagari}/u, th: /\p{Script=Thai}/u,
};

/** First guess at which field is which. The person confirms it before anything is imported. */
export function guessMapping(names: string[], samples: string[][], lang: string): Mapping {
  const map: Mapping = {};
  const free = new Set(names.map((_, i) => i));
  const take = (role: Role, i: number) => {
    if (i < 0 || map[role] !== undefined || !free.has(i)) return;
    map[role] = i;
    free.delete(i);
  };
  const filled = (i: number) => samples.some((s) => plain(s[i] ?? ''));
  take('audio', names.findIndex((_, i) => samples.some((s) => soundFile(s[i] ?? '')) && !filled(i)));
  take('picture', names.findIndex((_, i) => samples.some((s) => imageFile(s[i] ?? '')) && !filled(i)));
  // The script of the text is better evidence than a field name such as "Front".
  const script = SCRIPTS[lang];
  if (script) {
    const native = [...free].filter((i) => samples.length && samples.filter((s) => script.test(plain(s[i] ?? ''))).length > samples.length / 2);
    const length = (i: number) => samples.reduce((n, s) => n + plain(s[i] ?? '').length, 0);
    native.sort((a, b) => length(a) - length(b) || a - b);
    if (native.length) take('term', native[0]);
  }
  for (const [role, hint] of HINTS) take(role, names.findIndex((n, i) => free.has(i) && hint.test(n) && (role === 'audio' || role === 'picture' || filled(i))));
  const rest = () => [...free].filter(filled)[0] ?? -1;
  take('term', rest());
  take('meaning', rest());
  return map;
}

export function preview(deck: ParsedDeck, lang: string): Preview {
  const types = deck.types
    .map((t) => {
      const notes = deck.notes.filter((n) => n.mid === t.id);
      const samples = notes.slice(0, 40).map((n) => n.fields);
      return {
        id: t.id,
        name: t.name,
        fields: t.fields,
        count: notes.length,
        samples: notes.slice(0, 3).map((n) => n.fields.map((f) => plain(f).slice(0, 80) || (soundFile(f) ? 'Sound' : imageFile(f) ? 'Picture' : ''))),
        mapping: guessMapping(t.fields, samples, lang),
      };
    })
    .filter((t) => t.count > 0)
    .sort((a, b) => b.count - a.count);
  return {
    types,
    decks: [...new Set(deck.notes.map((n) => n.deck))].sort(),
    notes: deck.notes.length,
    studied: deck.notes.filter((n) => n.progress.length).length,
  };
}

export interface ImportOptions {
  mappings: Record<string, Mapping | null>;
  keepProgress: boolean;
}

export function importDeck(db: Db, lang: Language, data: Uint8Array, deck: ParsedDeck, opts: ImportOptions, now = Date.now()) {
  const listing = unzip(data, (n) => n === 'media');
  const byName = new Map([...(listing.media ? mediaNames(listing.media) : new Map<string, string>())].map(([k, v]) => [v, k]));
  const wanted = new Set<string>();
  for (const n of deck.notes) {
    const map = opts.mappings[n.mid];
    for (const file of [soundOf(n, map), pictureOf(n, map)]) if (byName.has(file)) wanted.add(byName.get(file)!);
  }
  const files = wanted.size ? unzip(data, (n) => wanted.has(n)) : {};
  const types = new Map(deck.types.map((t) => [t.id, t]));

  return db.tx(() => {
    const result = { added: 0, merged: 0, skipped: 0, audio: 0, pictures: 0 };
    const decks = new Map<string, number>();
    for (const n of deck.notes) {
      const map = opts.mappings[n.mid];
      const at = (role: Role) => (map?.[role] === undefined ? '' : plain(n.fields[map[role]!] ?? ''));
      const term = at('term');
      if (!map || !term) {
        result.skipped++;
        continue;
      }
      if (!decks.has(n.deck)) decks.set(n.deck, ensureDeck(db, lang.id, n.deck, now));
      const { id, added } = addWord(
        db, lang,
        {
          term, reading: at('reading') || furigana(n.fields[map.term!] ?? ''), meaning: at('meaning'), example: at('example'),
          exampleReading: at('exampleReading'), exampleMeaning: at('exampleMeaning'), notes: at('notes'),
        },
        { deckId: decks.get(n.deck), now },
      );
      if (added) result.added++;
      else result.merged++;

      const row = db.get('SELECT audio_id, picture_id, started FROM words WHERE id = ?', id)!;
      const store = (file: string) => {
        const bytes = file ? files[byName.get(file) ?? ''] : undefined;
        return bytes ? saveMedia(db, maybeZstd(bytes), file, { kind: 'deck' }) : null;
      };
      const audio = row.audio_id ? null : store(soundOf(n, map));
      const picture = row.picture_id ? null : store(pictureOf(n, map));
      if (audio) result.audio++;
      if (picture) result.pictures++;
      if (audio || picture) db.run('UPDATE words SET audio_id = COALESCE(audio_id, ?), picture_id = COALESCE(picture_id, ?) WHERE id = ?', audio, picture, id);

      // Never replace progress made in this app with an older import.
      if (opts.keepProgress && n.progress.length && !row.started) keepProgress(db, id, n.progress, types.get(n.mid)!, map, now);
      if (added && n.suspended && opts.keepProgress) db.run('UPDATE words SET suspended = 1 WHERE id = ?', id);
      syncSkills(db, id, now);
    }
    return result;
  });
}

/**
 * Carries Anki's schedule over. A side that Anki tested keeps its schedule. The
 * other sides start from a weaker version of it, so they are checked sooner.
 */
function keepProgress(db: Db, wordId: number, progress: Progress[], type: NoteType, map: Mapping, now: number): void {
  syncSkills(db, wordId, now);
  const set = (side: string, p: Progress) =>
    db.run(
      `UPDATE skills SET due = ?, stability = ?, difficulty = ?, state = ?, steps = 0, scheduled_days = ?, reps = ?, lapses = ?, last_review = ? WHERE word_id = ? AND side = ?`,
      Math.max(1, Math.round(p.due)), p.stability, p.difficulty, p.learning ? 3 : 2, p.stability, p.reps, p.lapses, Math.round(p.last), wordId, side,
    );
  const tested = new Map(progress.map((p) => [sideOf(type.fronts[p.ord] ?? '', type.fields, map) as string, p]));
  const strongest = progress.reduce((a, b) => (b.stability > a.stability ? b : a));
  for (const { side } of db.all('SELECT side FROM skills WHERE word_id = ? AND active = 1', wordId)) {
    const p = tested.get(side);
    if (p) set(side, p);
    else if (!strongest.learning) {
      const stability = strongest.stability * 0.4;
      set(side, { ...strongest, stability, reps: 1, lapses: 0, due: now + Math.random() * Math.max(1, stability) * DAY });
    }
  }
  const last = Math.max(...progress.map((p) => p.last));
  db.run('UPDATE words SET started = ?, last_review = ?, assumed = 0 WHERE id = ?', Math.round(Math.min(...progress.map((p) => p.last))), Math.round(last), wordId);
}

function soundOf(n: AnkiNote, map: Mapping | null | undefined): string {
  if (!map) return '';
  if (map.audio !== undefined) return soundFile(n.fields[map.audio] ?? '');
  // Many decks keep the sound inside the word or reading field.
  return soundFile(n.fields[map.term ?? -1] ?? '') || soundFile(n.fields[map.reading ?? -1] ?? '');
}

function pictureOf(n: AnkiNote, map: Mapping | null | undefined): string {
  return map?.picture === undefined ? '' : imageFile(n.fields[map.picture] ?? '');
}
