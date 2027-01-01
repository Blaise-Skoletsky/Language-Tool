import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

// The word base holds months of work, so the app keeps a copy of it for each
// of the last days it was opened, and can go back to one if the file breaks.

const KEEP = 7;
const NAME = /^words-(\d{4}-\d\d-\d\d)\.db$/;
const folder = (dir: string) => join(dir, 'backups');

/** The file is broken, as opposed to locked or out of space. */
export class DamagedError extends Error {}

/** SQLite's codes for a damaged file (11) and for a file that is no database (26). */
export const damaged = (e: unknown): boolean => e instanceof DamagedError || [11, 26].includes(((e as { errcode?: number })?.errcode ?? 0) & 0xff);

/** Days that have a copy, newest first. */
export function copies(dir: string): string[] {
  if (!existsSync(folder(dir))) return [];
  return readdirSync(folder(dir)).flatMap((f) => NAME.exec(f)?.[1] ?? []).sort().reverse();
}

/** Copies the word base once a day. A broken one is never copied, so it can't push out the good copies. */
export function keepCopy(dir: string, sql: DatabaseSync, now = new Date()): void {
  if (!sql.prepare('SELECT 1 FROM sqlite_master LIMIT 1').get()) return;
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  if (copies(dir).includes(day)) return;
  const [found] = Object.values(sql.prepare('PRAGMA quick_check(1)').get() ?? {});
  if (found !== 'ok') throw new DamagedError(`The word base is damaged: ${found}`);
  const part = join(folder(dir), 'new.part');
  try {
    mkdirSync(folder(dir), { recursive: true });
    rmSync(part, { force: true });
    sql.prepare('VACUUM INTO ?').run(part);
    renameSync(part, join(folder(dir), `words-${day}.db`));
    for (const old of copies(dir).slice(KEEP)) rmSync(join(folder(dir), `words-${old}.db`), { force: true });
  } catch (e) {
    if (damaged(e)) throw e;
    console.error('No copy of the word base was made.', e); // A full disk must not keep the app closed.
  }
}

/** Puts a copy in place of the broken word base, which is moved aside and never deleted. */
export function restoreCopy(dir: string, day: string): void {
  const copy = join(folder(dir), `words-${day}.db`);
  if (!existsSync(copy)) throw new Error(`There is no copy from ${day}.`);
  const aside = join(dir, `damaged-${Date.now()}`);
  mkdirSync(aside);
  for (const f of ['words.db', 'words.db-wal', 'words.db-shm']) if (existsSync(join(dir, f))) renameSync(join(dir, f), join(aside, f));
  copyFileSync(copy, join(dir, 'words.db'));
}
