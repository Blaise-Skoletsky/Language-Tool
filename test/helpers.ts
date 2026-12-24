import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/core/api.ts';

export const ROOT = join(import.meta.dirname, '..');

/** A fresh app with an empty word base. Nothing in the tests may reach the internet. */
export function app() {
  globalThis.fetch = async () => {
    throw new Error('offline');
  };
  const dir = mkdtempSync(join(tmpdir(), 'lt-test-'));
  const { handle, db } = createApp({ dataDir: dir, root: ROOT, uiDir: join(dir, 'ui') });
  const call = async (method: string, path: string, body?: unknown): Promise<any> => {
    const raw = body instanceof Uint8Array;
    const res = await handle(new Request(`http://app${path}`, {
      method, body: body === undefined ? undefined : raw ? (body as BodyInit) : JSON.stringify(body), headers: raw ? {} : { 'Content-Type': 'application/json' },
    }));
    const out = (res.headers.get('content-type') ?? '').includes('json') ? await res.json() : new Uint8Array(await res.arrayBuffer());
    if (!res.ok) throw Object.assign(new Error((out as any).error ?? String(res.status)), { status: res.status });
    return out;
  };
  return { call, db, dir };
}

/** Puts a stand-in for the claude or codex program in place. `script` is the body of a Node program. */
export function fakeTool(dir: string, name: string, script: string): string {
  const path = join(dir, name);
  writeFileSync(path, `#!/usr/bin/env node\nconst input = require('fs').readFileSync(0, 'utf8'); const args = process.argv.slice(2);\n${script}`);
  chmodSync(path, 0o755);
  return path;
}

export async function waitFor<T>(get: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  for (let i = 0; i < 200; i++) {
    const v = await get();
    if (ok(v)) return v;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('timed out');
}
