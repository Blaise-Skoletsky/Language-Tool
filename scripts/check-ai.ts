// Sends one real request of each kind through the signed-in Claude Code or Codex and prints the replies.
// Uses an empty data folder that it deletes afterwards. Usage: npm run check:ai claude zh
// A third word picks the checks with that word in their name: npm run check:ai claude zh writing
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { createApp } from '../src/core/api.ts';
import { settled } from '../src/core/stock.ts';

const [provider = 'claude', code = 'zh', only = ''] = process.argv.slice(2);
const root = resolve(import.meta.dirname, '..');
const dataDir = mkdtempSync(join(tmpdir(), 'language-tool-ai-'));
const { handle, db } = createApp({ dataDir, root, uiDir: dataDir });

async function call(method: string, path: string, body?: unknown): Promise<any> {
  const res = await handle(new Request(`http://app/api${path}`, { method, body: body ? JSON.stringify(body) : undefined, headers: { 'content-type': 'application/json' } }));
  const out = await res.json();
  if (!res.ok) throw new Error(out.error);
  return out;
}
let failed = 0;
async function check(name: string, run: () => Promise<unknown>): Promise<void> {
  if (!name.includes(only)) return;
  const from = Date.now();
  try {
    const out = await run();
    console.log(`ok    ${name} (${((Date.now() - from) / 1000).toFixed(1)} s)\n${JSON.stringify(out, null, 1).slice(0, 1500)}\n`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${name}: ${(e as Error).message}\n`);
  }
}

const status = (await call('GET', '/ai/status'))[provider];
console.log(provider, status.detail);
await call('PUT', '/settings', { provider, stockLimit: '0' }); // Only the requests below are made.
const lang = await call('POST', '/languages', { code, nativeCode: 'en' });
const { words } = await call('POST', `/languages/${lang.id}/lesson`, { number: 1 });
await call('POST', `/languages/${lang.id}/lesson/done`, { words: words.map((w: any) => w.id) });

await check('judge an answer', () => call('POST', `/words/${words[0].id}/judge`, { side: 'meaning', heard: words[0].meaning }));
await check('explain a word', () => call('POST', `/languages/${lang.id}/lookup`, { surface: words[2].term, sentence: words[2].example }));
await check('conversation', async () => {
  const chat = await call('POST', `/languages/${lang.id}/chats`, { topic: 'Ordering food' });
  return (await call('POST', `/chats/${chat.id}`, { message: code === 'zh' ? '我喝想茶' : 'Je veux un eau', spoken: false })).turns;
});
await check('write a text', async () => (await call('POST', `/languages/${lang.id}/texts`, { topic: 'a cat', length: 60 })).text);
await check('grammar lesson', () => call('POST', `/languages/${lang.id}/grammar`, { unit: 1 }));
await check('listening sentences', async () => (await call('POST', `/languages/${lang.id}/listen`)).map((i: any) => [i.text, i.reading, i.translation]));
await check('writing exercise', async () => {
  await call('POST', `/languages/${lang.id}/level`, { band: 0 });
  const { next } = await call('POST', `/languages/${lang.id}/writing`);
  const { writing } = await call('POST', `/writing/${next[0].id}`, { answer: code === 'zh' ? 'wo hen xihuan he cha yi bei' : 'Je aime boire une café' });
  return { questions: next.map((q: any) => [q.question, q.translation]), writing };
});
// Prepares a unit the way the app does and prints how long each request took. Only runs when asked for: npm run check:ai codex fr unit
if (only === 'unit') await check('prepare a whole unit', async () => {
  await call('PUT', '/settings', { stockLimit: '5' });
  const { bands } = await call('GET', `/languages/${lang.id}/home`).then((h) => h.level);
  await call('POST', `/languages/${lang.id}/level`, { band: bands.length - 3 });
  await settled(db);
  for (const l of JSON.parse(db.setting('stockLog'))) console.log(`${l.at}  unit ${l.unit}  ${l.kind}  ${l.seconds} s  ${l.problem ?? ''}`);
  await call('PUT', '/settings', { stockLimit: '0' });
  return (await call('GET', `/languages/${lang.id}/ready`)).units.map((u: any) => u.parts.filter((p: any) => !p.written).map((p: any) => p.key));
});
await check('dictionary question', () => call('POST', `/languages/${lang.id}/dictionary/ask`, { q: 'umbrella' }));
await check('example sentences', () => call('POST', `/languages/${lang.id}/dictionary/examples`, { term: words[2].term, meaning: words[2].meaning }));
await check('make a deck', async () => {
  await call('POST', `/languages/${lang.id}/decks/generate`, { request: '5 words for ordering coffee' });
  for (let i = 0; i < 180; i++) {
    const [job] = await call('GET', `/languages/${lang.id}/jobs`);
    if (job.state === 'failed') throw new Error(job.message);
    if (job.state === 'done') return (await call('GET', `/languages/${lang.id}/words?deck=${job.deckId}`)).words.map((w: any) => [w.term, w.reading, w.meaning, w.example, w.emoji]);
    await wait(1000);
  }
  throw new Error('The deck took more than three minutes.');
});
await check('find texts online', () => call('POST', `/languages/${lang.id}/find`, { topic: 'food' }));

await wait(3000); // Lets recordings that are still downloading finish before the folder goes.
db.close();
rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
process.exit(failed ? 1 : 0);
