// Looks for real recordings and photos the way the app does, and prints what it finds. Uses no AI.
// Uses an empty data folder that it deletes afterwards. Usage: npm run check:media
import { AGENT } from '../src/core/agent.ts';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { Db } from '../src/core/db.ts';
import { fetchPicture, mediaPath, saveMedia, searchCommons, searchPictures, searchSentences } from '../src/core/media.ts';

const dir = mkdtempSync(join(tmpdir(), 'language-tool-media-'));
const db = new Db(dir);
let failed = 0;

async function check(name: string, run: () => Promise<string>): Promise<void> {
  try {
    console.log(`ok    ${name}: ${await run()}`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${name}: ${(e as Error).message || (e as Error).constructor.name}`);
  }
  await wait(1500);
}

/** Stores the file as the app would and shows its size and first bytes, which tell its real type. */
function store(data: Uint8Array, address: string): string {
  const id = saveMedia(db, data, new URL(address, 'https://commons.wikimedia.org').pathname, { kind: 'person' });
  if (!id) throw new Error(`The app cannot store ${address}`);
  const { file, mime } = db.get('SELECT file, mime FROM media WHERE id = ?', id)!;
  const head = readFileSync(mediaPath(db, file)).subarray(0, 12);
  return `${mime}, ${data.length} bytes, starts with ${JSON.stringify(head.toString('latin1'))}`;
}

const words = [['fr', 'chien'], ['fr', 'bonjour'], ['fr', 'manger'], ['fr', 'eau'], ['zh', '水'], ['zh', '你好'], ['zh', '朋友'], ['de', 'Hund'], ['es', 'perro']];
for (const [code, term] of words) {
  await check(`recording of ${term} (${code})`, async () => {
    const found = await searchCommons(term, code, '');
    if (!found) return 'none on Wikimedia Commons';
    const res = await fetch(found.url, { headers: { 'User-Agent': AGENT } });
    if (!res.ok) throw new Error(`${found.name} answered ${res.status}`);
    return `${found.name}, by ${found.author}, ${found.license}; ${store(new Uint8Array(await res.arrayBuffer()), found.url)}`;
  });
}
for (const query of ['cat animal', 'cup of tea', 'train station', 'apple fruit']) {
  await check(`photo of ${query}`, async () => {
    const found = await searchPictures(query);
    if (!found.length) throw new Error('nothing found');
    console.log(`      address: ${found[0].thumb}`);
    return `${found.length} found; ${found[0].source}, by ${found[0].author}, ${found[0].license}; ${store(await fetchPicture(found[0].thumb), found[0].thumb)}`;
  });
}
await check('French sentences', async () => JSON.stringify((await searchSentences('chien', 'fra', 'eng', 10)).slice(0, 2)));
await check('Chinese sentences', async () => JSON.stringify((await searchSentences('朋友', 'cmn', 'eng', 10)).slice(0, 2)));

db.close();
rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
process.exit(failed ? 1 : 0);
