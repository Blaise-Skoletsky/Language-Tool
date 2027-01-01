import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { keepCopy } from './backup.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS languages (
  id INTEGER PRIMARY KEY, code TEXT NOT NULL, name TEXT NOT NULL,
  native TEXT NOT NULL, native_code TEXT NOT NULL,
  offset REAL NOT NULL DEFAULT 0, new_per_day INTEGER NOT NULL DEFAULT 10,
  sides TEXT NOT NULL DEFAULT 'written,reading,meaning,sound,picture', created INTEGER NOT NULL,
  UNIQUE (code, name)
);
CREATE TABLE IF NOT EXISTS media (
  id INTEGER PRIMARY KEY, file TEXT NOT NULL, mime TEXT NOT NULL,
  kind TEXT NOT NULL, author TEXT NOT NULL DEFAULT '',
  license TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS words (
  id INTEGER PRIMARY KEY, lang_id INTEGER NOT NULL REFERENCES languages(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'word', term TEXT NOT NULL, key TEXT NOT NULL,
  reading TEXT NOT NULL DEFAULT '', meaning TEXT NOT NULL DEFAULT '',
  example TEXT NOT NULL DEFAULT '', example_reading TEXT NOT NULL DEFAULT '',
  example_meaning TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', emoji TEXT NOT NULL DEFAULT '',
  -- 1 while the meaning is a raw dictionary entry that the AI has not looked at yet.
  rough INTEGER NOT NULL DEFAULT 0,
  audio_id INTEGER REFERENCES media(id) ON DELETE SET NULL, audio_hint TEXT NOT NULL DEFAULT '', audio_checked INTEGER NOT NULL DEFAULT 0,
  picture_id INTEGER REFERENCES media(id) ON DELETE SET NULL, picture_query TEXT NOT NULL DEFAULT '', picture_checked INTEGER NOT NULL DEFAULT 0,
  stage TEXT NOT NULL DEFAULT 'unknown', assumed INTEGER NOT NULL DEFAULT 0, suspended INTEGER NOT NULL DEFAULT 0,
  started INTEGER NOT NULL DEFAULT 0, last_review INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL,
  UNIQUE (lang_id, term)
);
CREATE INDEX IF NOT EXISTS words_key ON words (lang_id, key);
CREATE INDEX IF NOT EXISTS words_stage ON words (lang_id, stage);
-- One row for each side of a word. Every side has its own schedule.
CREATE TABLE IF NOT EXISTS skills (
  id INTEGER PRIMARY KEY, word_id INTEGER NOT NULL REFERENCES words(id) ON DELETE CASCADE,
  side TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
  due INTEGER NOT NULL DEFAULT 0, stability REAL NOT NULL DEFAULT 0, difficulty REAL NOT NULL DEFAULT 0,
  state INTEGER NOT NULL DEFAULT 0, steps INTEGER NOT NULL DEFAULT 0, scheduled_days REAL NOT NULL DEFAULT 0,
  reps INTEGER NOT NULL DEFAULT 0, lapses INTEGER NOT NULL DEFAULT 0, last_review INTEGER NOT NULL DEFAULT 0,
  UNIQUE (word_id, side)
);
CREATE INDEX IF NOT EXISTS skills_due ON skills (due) WHERE due > 0;
CREATE TABLE IF NOT EXISTS decks (
  id INTEGER PRIMARY KEY, lang_id INTEGER NOT NULL REFERENCES languages(id) ON DELETE CASCADE,
  name TEXT NOT NULL, created INTEGER NOT NULL, UNIQUE (lang_id, name)
);
CREATE TABLE IF NOT EXISTS deck_words (
  deck_id INTEGER NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  word_id INTEGER NOT NULL REFERENCES words(id) ON DELETE CASCADE,
  PRIMARY KEY (deck_id, word_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS deck_words_word ON deck_words (word_id);
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY, word_id INTEGER NOT NULL REFERENCES words(id) ON DELETE CASCADE, side TEXT NOT NULL,
  ts INTEGER NOT NULL, rating INTEGER NOT NULL, mode TEXT NOT NULL, before TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS reviews_ts ON reviews (ts);
CREATE INDEX IF NOT EXISTS reviews_word ON reviews (word_id);
CREATE TABLE IF NOT EXISTS chats (
  id INTEGER PRIMARY KEY, lang_id INTEGER NOT NULL REFERENCES languages(id) ON DELETE CASCADE,
  topic TEXT NOT NULL, created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS turns (
  id INTEGER PRIMARY KEY, chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  role TEXT NOT NULL, body TEXT NOT NULL, rating TEXT
);
CREATE TABLE IF NOT EXISTS texts (
  id INTEGER PRIMARY KEY, lang_id INTEGER NOT NULL REFERENCES languages(id) ON DELETE CASCADE,
  title TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL, finished INTEGER, rating TEXT
);
CREATE TABLE IF NOT EXISTS clips (
  lang TEXT NOT NULL, text TEXT NOT NULL, file TEXT NOT NULL, verified INTEGER NOT NULL, PRIMARY KEY (lang, text)
);
CREATE TABLE IF NOT EXISTS checkpoints (
  lang_id INTEGER NOT NULL REFERENCES languages(id) ON DELETE CASCADE, number INTEGER NOT NULL, passed INTEGER NOT NULL,
  PRIMARY KEY (lang_id, number)
);
-- List words that turned out not to be worth teaching, such as names.
CREATE TABLE IF NOT EXISTS skipped (
  lang_id INTEGER NOT NULL REFERENCES languages(id) ON DELETE CASCADE, key TEXT NOT NULL, PRIMARY KEY (lang_id, key)
);
CREATE TABLE IF NOT EXISTS coins (
  id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, lang_id INTEGER, amount INTEGER NOT NULL, reason TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS coins_ts ON coins (ts);
CREATE TABLE IF NOT EXISTS grammar (
  lang_id INTEGER NOT NULL REFERENCES languages(id) ON DELETE CASCADE, unit INTEGER NOT NULL,
  title TEXT NOT NULL, body TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (lang_id, unit)
);
-- The parts of a unit other than word lessons: listening, talking, reading, grammar and drawing.
CREATE TABLE IF NOT EXISTS steps (
  lang_id INTEGER NOT NULL REFERENCES languages(id) ON DELETE CASCADE, unit INTEGER NOT NULL, kind TEXT NOT NULL,
  state TEXT NOT NULL, PRIMARY KEY (lang_id, unit, kind)
);
CREATE TABLE IF NOT EXISTS drawings (
  lang_id INTEGER NOT NULL REFERENCES languages(id) ON DELETE CASCADE, char TEXT NOT NULL,
  last INTEGER NOT NULL, best INTEGER NOT NULL, times INTEGER NOT NULL, days INTEGER NOT NULL, due INTEGER NOT NULL,
  PRIMARY KEY (lang_id, char)
);
-- Pairs of words that the learner took for each other, the lower id first. due is 0 while it may have been a guess.
CREATE TABLE IF NOT EXISTS mixups (
  a INTEGER NOT NULL REFERENCES words(id) ON DELETE CASCADE, b INTEGER NOT NULL REFERENCES words(id) ON DELETE CASCADE,
  times INTEGER NOT NULL, clean INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL, PRIMARY KEY (a, b)
);
CREATE INDEX IF NOT EXISTS mixups_b ON mixups (b);
-- What was made for each unit of the path, so that nothing is asked for twice.
CREATE TABLE IF NOT EXISTS unit_stock (
  lang_id INTEGER NOT NULL REFERENCES languages(id) ON DELETE CASCADE, unit INTEGER NOT NULL, kind TEXT NOT NULL,
  times INTEGER NOT NULL, PRIMARY KEY (lang_id, unit, kind)
);
-- The app's own text for languages without a file of labels.
CREATE TABLE IF NOT EXISTS ui_labels (
  lang_id INTEGER NOT NULL REFERENCES languages(id) ON DELETE CASCADE, english TEXT NOT NULL, text TEXT NOT NULL,
  reading TEXT NOT NULL, words TEXT NOT NULL, PRIMARY KEY (lang_id, english)
);
CREATE TABLE IF NOT EXISTS writings (
  id INTEGER PRIMARY KEY, lang_id INTEGER NOT NULL REFERENCES languages(id) ON DELETE CASCADE,
  question TEXT NOT NULL, reading TEXT NOT NULL, translation TEXT NOT NULL, sentences INTEGER NOT NULL, created INTEGER NOT NULL,
  answer TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '', answered INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS lookups (lang TEXT NOT NULL, term TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (lang, term));
CREATE TABLE IF NOT EXISTS links (
  id INTEGER PRIMARY KEY, lang_id INTEGER NOT NULL REFERENCES languages(id) ON DELETE CASCADE,
  url TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL, UNIQUE (lang_id, url)
);
`;

/** Columns that came after the first version, for word bases made before them. */
const ADDED: [string, string, string][] = [
  ['languages', 'script', "TEXT NOT NULL DEFAULT 'simplified'"],
  // 1 while a conversation the app opened ahead of time waits for the learner.
  ['chats', 'waiting', 'INTEGER NOT NULL DEFAULT 0'],
  ['texts', 'url', "TEXT NOT NULL DEFAULT ''"],
  ['texts', 'opened', 'INTEGER NOT NULL DEFAULT 0'],
  ['words', 'heard', 'INTEGER NOT NULL DEFAULT 0'],
  // 1 while a word waits for its lesson. It is already described, but not yet in the cards.
  ['words', 'prepared', 'INTEGER NOT NULL DEFAULT 0'],
  // What the word means in the language being learned. '-' means the AI had no good one.
  ['words', 'definition', "TEXT NOT NULL DEFAULT ''"],
  // Wrong answers close to the right one, from the AI, separated by " | ".
  ['words', 'near', "TEXT NOT NULL DEFAULT ''"],
  // When the learner said "I know this word", and how often they have missed it since.
  ['words', 'claimed', 'INTEGER NOT NULL DEFAULT 0'],
  ['words', 'slips', 'INTEGER NOT NULL DEFAULT 0'],
];

export type Row = Record<string, any>;

export class Db {
  readonly dir: string;
  private sql: DatabaseSync;
  closed = false;
  private depth = 0;
  private statements = new Map<string, StatementSync>();

  constructor(dir: string) {
    this.dir = dir;
    mkdirSync(join(dir, 'media'), { recursive: true });
    this.sql = new DatabaseSync(join(dir, 'words.db'));
    try {
      this.sql.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
      keepCopy(dir, this.sql); // Before a new version changes the tables.
      this.sql.exec(SCHEMA);
      for (const [table, column, type] of ADDED) {
        const has = this.sql.prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = '${column}'`).get();
        if (!has) this.sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
      }
    } catch (e) {
      this.close(); // Windows can't move a file that is still open.
      throw e;
    }
  }

  private prepare(query: string): StatementSync {
    let s = this.statements.get(query);
    if (!s) this.statements.set(query, (s = this.sql.prepare(query)));
    return s;
  }

  all(query: string, ...args: SQLInputValue[]): Row[] {
    return this.prepare(query).all(...args) as Row[];
  }

  get(query: string, ...args: SQLInputValue[]): Row | undefined {
    return this.prepare(query).get(...args) as Row | undefined;
  }

  run(query: string, ...args: SQLInputValue[]): { id: number; changes: number } {
    const r = this.prepare(query).run(...args);
    return { id: Number(r.lastInsertRowid), changes: Number(r.changes) };
  }

  /** Runs `fn` in a transaction. Nested calls join the outer one. */
  tx<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    this.sql.exec('BEGIN IMMEDIATE');
    this.depth++;
    try {
      const out = fn();
      this.sql.exec('COMMIT');
      return out;
    } catch (e) {
      this.sql.exec('ROLLBACK');
      throw e;
    } finally {
      this.depth--;
    }
  }

  setting(key: string): string {
    return (this.get('SELECT value FROM settings WHERE key = ?', key)?.value as string) ?? '';
  }

  setSetting(key: string, value: string): void {
    this.run('INSERT INTO settings VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, value);
  }

  close(): void {
    this.closed = true;
    this.sql.close();
  }
}

/** An error whose message is written for the person using the app. */
export class UserError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}
