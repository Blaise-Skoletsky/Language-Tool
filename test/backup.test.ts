import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { copies, damaged, keepCopy, restoreCopy } from '../src/core/backup.ts';
import { Db } from '../src/core/db.ts';

const fresh = () => mkdtempSync(join(tmpdir(), 'lt-backup-'));

test('the word base is copied once a day, and the last seven copies stay', () => {
  const dir = fresh();
  new Db(dir).close();
  assert.deepEqual(copies(dir), [], 'an empty new base needs no copy');
  const db = new Db(dir);
  assert.equal(copies(dir).length, 1);
  const sql = (db as any).sql;
  for (let day = 1; day <= 9; day++) for (const hour of [9, 20]) keepCopy(dir, sql, new Date(2031, 0, day, hour));
  assert.deepEqual(copies(dir), [9, 8, 7, 6, 5, 4, 3].map((d) => `2031-01-0${d}`));
  db.close();
});

test('a damaged word base is recognised, kept aside and replaced by a copy', () => {
  const dir = fresh();
  let db = new Db(dir);
  db.setSetting('theme', 'theme:lake');
  db.close();
  new Db(dir).close();
  const [day] = copies(dir);
  writeFileSync(join(dir, 'words.db'), 'no database '.repeat(1000));
  assert.throws(() => new Db(dir), (e) => damaged(e));
  assert.deepEqual(copies(dir), [day], 'the good copy is still there');
  restoreCopy(dir, day);
  db = new Db(dir);
  assert.equal(db.setting('theme'), 'theme:lake');
  db.close();
  assert.equal(readdirSync(dir).filter((f) => f.startsWith('damaged-')).length, 1);
});

test('damage inside the file is found before a copy is made of it', async () => {
  const dir = fresh();
  let db = new Db(dir);
  db.tx(() => {
    for (let i = 0; i < 3000; i++) db.setSetting(`key${i}`, 'x'.repeat(50));
  });
  db.close();
  const { openSync, writeSync, closeSync, statSync } = await import('node:fs');
  const file = join(dir, 'words.db');
  const f = openSync(file, 'r+');
  writeSync(f, Buffer.alloc(4096 * 6, 0x5a), 0, 4096 * 6, Math.floor(statSync(file).size / 4096 - 20) * 4096);
  closeSync(f);
  assert.throws(() => new Db(dir), (e) => damaged(e));
  assert.deepEqual(copies(dir), []);
});

test('a locked or missing file is not called damaged', () => {
  assert.equal(damaged({ errcode: 5 }), false);
  assert.equal(damaged(new Error('disk full')), false);
});
