import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { zipSync, type Zippable } from 'fflate';
import { Db, UserError } from '../db.ts';
import { mediaPath } from '../media.ts';

const MODEL = 1766600000001;
const FIELDS = ['Word', 'Reading', 'Meaning', 'Audio', 'Picture', 'Example', 'Example reading', 'Example meaning', 'Notes'];
const BACK = `<div class="word">{{Word}}</div><div class="reading">{{Reading}}</div><div class="meaning">{{Meaning}}</div>{{Picture}}{{Audio}}
{{#Example}}<hr><div class="example">{{Example}}</div><div class="reading">{{Example reading}}</div><div>{{Example meaning}}</div>{{/Example}}
{{#Notes}}<div class="notes">{{Notes}}</div>{{/Notes}}`;
const CSS = `.card { font: 20px/1.5 "Segoe UI", sans-serif; text-align: center; }
.word { font-size: 44px; } .reading { opacity: .7; } .meaning { font-size: 24px; } .notes { margin-top: 1em; font-size: 16px; opacity: .7; }`;

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');

function guid(langId: number, term: string): string {
  // The same word always gets the same id, so exporting twice updates notes in Anki and doesn't copy them.
  return createHash('sha1').update(`language-tool:${langId}:${term}`).digest('base64url').slice(0, 12);
}

/** Writes a deck as an .apkg file with one card for each side of the word. */
export function exportDeck(db: Db, deckId: number, now = Date.now()): { name: string; data: Uint8Array } {
  const deck = db.get('SELECT * FROM decks WHERE id = ?', deckId);
  if (!deck) throw new UserError('That deck no longer exists.', 404);
  const words = db.all('SELECT w.*, m.file, p.file AS picture FROM words w JOIN deck_words dw ON dw.word_id = w.id LEFT JOIN media m ON m.id = w.audio_id LEFT JOIN media p ON p.id = w.picture_id WHERE dw.deck_id = ? ORDER BY w.id', deckId);
  if (!words.length) throw new UserError('This deck has no words to export.');

  const sec = Math.floor(now / 1000);
  const did = 1_700_000_000_000 + deckId;
  const templates = [
    ['Written first', '<div class="word">{{Word}}</div>'],
    ['Meaning first', '{{#Meaning}}<div class="meaning">{{Meaning}}</div>{{/Meaning}}'],
    ['Sound first', '{{#Audio}}{{Audio}}{{/Audio}}'],
    ['Reading first', '{{#Reading}}<div class="word">{{Reading}}</div>{{/Reading}}'],
    ['Picture first', '{{#Picture}}{{Picture}}{{/Picture}}'],
  ];
  const model = {
    id: MODEL, name: 'Language Tool', type: 0, mod: sec, usn: -1, sortf: 0, did, tags: [], vers: [], css: CSS, latexPre: '', latexPost: '',
    flds: FIELDS.map((name, ord) => ({ name, ord, sticky: false, rtl: false, font: 'Segoe UI', size: 20, media: [] })),
    tmpls: templates.map(([name, qfmt], ord) => ({ name, ord, qfmt, afmt: BACK, did: null, bqfmt: '', bafmt: '' })),
    req: [[0, 'any', [0]], [1, 'any', [2]], [2, 'any', [3]], [3, 'any', [1]], [4, 'any', [4]]],
  };
  const deckJson = (id: number, name: string) => ({
    id, name, mod: sec, usn: -1, lrnToday: [0, 0], revToday: [0, 0], newToday: [0, 0], timeToday: [0, 0],
    collapsed: false, browserCollapsed: false, desc: '', dyn: 0, conf: 1, extendNew: 0, extendRev: 0,
  });
  const conf = {
    1: {
      id: 1, name: 'Default', mod: 0, usn: 0, maxTaken: 60, autoplay: true, timer: 0, replayq: true, dyn: false,
      new: { bury: true, delays: [1, 10], initialFactor: 2500, ints: [1, 4, 7], order: 1, perDay: 20, separate: true },
      rev: { bury: true, ease4: 1.3, fuzz: 0.05, ivlFct: 1, maxIvl: 36500, minSpace: 1, perDay: 200 },
      lapse: { delays: [10], leechAction: 0, leechFails: 8, minInt: 1, mult: 0 },
    },
  };

  const dir = mkdtempSync(join(tmpdir(), 'language-tool-'));
  const path = join(dir, 'collection.anki2');
  try {
    const sql = new DatabaseSync(path);
    sql.exec(`BEGIN;
CREATE TABLE col (id integer primary key, crt integer not null, mod integer not null, scm integer not null, ver integer not null, dty integer not null, usn integer not null, ls integer not null, conf text not null, models text not null, decks text not null, dconf text not null, tags text not null);
CREATE TABLE notes (id integer primary key, guid text not null, mid integer not null, mod integer not null, usn integer not null, tags text not null, flds text not null, sfld integer not null, csum integer not null, flags integer not null, data text not null);
CREATE TABLE cards (id integer primary key, nid integer not null, did integer not null, ord integer not null, mod integer not null, usn integer not null, type integer not null, queue integer not null, due integer not null, ivl integer not null, factor integer not null, reps integer not null, lapses integer not null, left integer not null, odue integer not null, odid integer not null, flags integer not null, data text not null);
CREATE TABLE revlog (id integer primary key, cid integer not null, usn integer not null, ease integer not null, ivl integer not null, lastIvl integer not null, factor integer not null, time integer not null, type integer not null);
CREATE TABLE graves (usn integer not null, oid integer not null, type integer not null);
CREATE INDEX ix_notes_usn on notes (usn); CREATE INDEX ix_cards_usn on cards (usn); CREATE INDEX ix_revlog_usn on revlog (usn);
CREATE INDEX ix_cards_nid on cards (nid); CREATE INDEX ix_cards_sched on cards (did, queue, due); CREATE INDEX ix_revlog_cid on revlog (cid); CREATE INDEX ix_notes_csum on notes (csum);`);
    const colConf = { nextPos: words.length + 1, estTimes: true, activeDecks: [1], sortType: 'noteFld', timeLim: 0, sortBackwards: false, addToCur: true, curDeck: 1, newSpread: 0, dueCounts: true, curModel: String(MODEL), collapseTime: 1200 };
    sql.prepare('INSERT INTO col VALUES (1, ?, ?, ?, 11, 0, 0, 0, ?, ?, ?, ?, ?)').run(
      sec, now, now, JSON.stringify(colConf), JSON.stringify({ [MODEL]: model }),
      JSON.stringify({ 1: deckJson(1, 'Default'), [did]: deckJson(did, deck.name) }), JSON.stringify(conf), '{}',
    );
    const note = sql.prepare("INSERT INTO notes VALUES (?, ?, ?, ?, -1, '', ?, ?, ?, 0, '')");
    const card = sql.prepare("INSERT INTO cards VALUES (?, ?, ?, ?, ?, -1, 0, 0, ?, 0, 0, 0, 0, 0, 0, 0, 0, '')");
    const zip: Zippable = {};
    const media: Record<string, string> = {};
    words.forEach((w, i) => {
      const nid = now + i;
      const attach = (file: string) => {
        const member = String(Object.keys(media).length);
        const name = `language-tool-${guid(w.lang_id, w.term)}${extname(file)}`;
        zip[member] = [new Uint8Array(readFileSync(mediaPath(db, file))), { level: 0 }];
        media[member] = name;
        return name;
      };
      const sound = w.file ? `[sound:${attach(w.file)}]` : '';
      const picture = w.picture ? `<img src="${attach(w.picture)}">` : w.emoji ? `<div style="font-size:96px">${w.emoji}</div>` : '';
      const f = [w.term, w.reading, w.meaning].map(escape);
      const flds = [...f, sound, picture, ...[w.example, w.example_reading, w.example_meaning, w.notes].map(escape)];
      const csum = parseInt(createHash('sha1').update(flds[0]).digest('hex').slice(0, 8), 16);
      note.run(nid, guid(w.lang_id, w.term), MODEL, sec, flds.join('\x1f'), flds[0], csum);
      const sides = [0, ...(w.meaning ? [1] : []), ...(sound ? [2] : []), ...(w.reading ? [3] : []), ...(picture ? [4] : [])];
      for (const ord of sides) card.run(now + i * templates.length + ord, nid, did, ord, sec, i + 1);
    });
    sql.exec('COMMIT');
    sql.close();
    zip['collection.anki2'] = new Uint8Array(readFileSync(path));
    zip.media = new TextEncoder().encode(JSON.stringify(media));
    return { name: `${deck.name.replace(/[^\p{L}\p{N} _-]+/gu, ' ').trim() || 'deck'}.apkg`, data: zipSync(zip) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
