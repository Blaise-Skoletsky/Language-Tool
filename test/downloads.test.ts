import assert from 'node:assert/strict';
import { test } from 'node:test';
// @ts-expect-error The script is plain JavaScript.
import { count } from '../scripts/downloads.mjs';

test('downloads by people are kept apart from updates', () => {
  const asset = (name: string, download_count: number) => ({ name, download_count });
  const release = { tag_name: 'v1.0.0', published_at: '2031-01-05T10:00:00Z', draft: false, assets: [asset('App-Setup.exe', 7), asset('App-Setup-1.0.0.exe', 20), asset('App-Setup-1.0.0.exe.blockmap', 9), asset('latest.yml', 50)] };
  assert.deepEqual(count([release, { ...release, draft: true }]), [{ version: 'v1.0.0', date: '2031-01-05', people: 7, updates: 20, checks: 50 }]);
});
