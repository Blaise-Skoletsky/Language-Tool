// Opens the real desktop app with an empty data folder and walks through the first minutes.
// Pass a path to test a packaged app: node scripts/smoke.mjs "release/win-unpacked/Pentaglot.exe"
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const step = (name) => console.log(`${process.uptime().toFixed(1)} s  ${name}`);
const packaged = process.argv[2];
const data = mkdtempSync(join(tmpdir(), 'language-tool-'));
const program = packaged ? resolve(packaged) : (await import('electron')).default;
const args = [...(packaged ? [] : ['.']), '--remote-debugging-port=0', '--use-fake-device-for-media-stream', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])];
const child = spawn(program, args, { env: { ...process.env, LANGUAGE_TOOL_DATA: data }, stdio: ['ignore', 'inherit', 'pipe'] });
let log = '';
child.stderr.on('data', (d) => (log += d));
const late = setTimeout(() => {
  console.error(`Gave up after 90 seconds.\n${log}`);
  child.kill();
  process.exit(1);
}, 90_000);

/** Tries until there is a result. */
async function until(what, get) {
  for (let i = 0; i < 150; i++) {
    if (child.exitCode !== null) throw new Error(`The app closed with code ${child.exitCode}.\n${log}`);
    const found = await get();
    if (found) return found;
    await wait(200);
  }
  throw new Error(`Waited 30 seconds for ${what}.\n${log}`);
}

const port = await until('the app to start', () => log.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)?.[1]);
const target = await until('the window', async () => {
  const pages = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json(), () => []);
  return pages.find((p) => p.type === 'page' && p.url.startsWith('app://'));
});
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((done, fail) => {
  socket.onopen = done;
  socket.onerror = fail;
});
const waiting = new Map();
const errors = [];
socket.onmessage = ({ data: raw }) => {
  const m = JSON.parse(raw);
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  waiting.get(m.id)?.(m.result ?? m.error);
  waiting.delete(m.id);
};
let id = 0;
const send = (method, params = {}) => new Promise((done) => {
  waiting.set(++id, done);
  socket.send(JSON.stringify({ id, method, params }));
});
async function run(code) {
  const out = await send('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true });
  if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description ?? 'The page failed.');
  return out.result.value;
}
const click = (text) => until(`"${text}"`, () => run(`(() => {
  const b = [...document.querySelectorAll('button:not(:disabled)')].find((b) => b.innerText.includes(${JSON.stringify(text)}));
  b?.click();
  return !!b;
})()`));

await send('Runtime.enable');
step('window open');
const shows = (text) => until(`"${text}"`, () => run(`document.querySelector('h1')?.innerText === ${JSON.stringify(text)}`));
await click('French');
await click('Continue');
for (const title of ['Connect your AI', 'Let the app hear and speak']) {
  await shows(title);
  await click('Continue');
}
for (const text of ['None yet', 'Start lesson']) await click(text);
await until('the first word', () => run(`document.querySelector('.bigterm')?.innerText === 'bonjour'`));
step('lesson open');
const { data: picture } = await send('Page.captureScreenshot');
mkdirSync('test-output', { recursive: true });
writeFileSync('test-output/lesson.png', Buffer.from(picture, 'base64'));

const facts = await run(`(async () => ({
  isolated: crossOriginIsolated,
  node: typeof globalThis.require,
  mic: await navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => s.getTracks().length, (e) => e.name),
  camera: await navigator.mediaDevices.getUserMedia({ video: true }).then(() => 'allowed', () => 'refused'),
  outside: await fetch('https://example.com').then(() => 'allowed', () => 'refused'),
}))()`);
assert.deepEqual(facts, { isolated: true, node: 'undefined', mic: 1, camera: 'refused', outside: 'refused' });
assert.deepEqual(errors, []);
step('microphone allowed, camera and other sites refused');

const chinese = await run(`(async () => {
  const api = (path, body) => fetch('/api' + path, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  const { id } = await api('/languages', { code: 'zh', nativeCode: 'en' });
  const [found] = await api('/languages/' + id + '/dictionary?q=xiexie');
  return { term: found.term, traditional: found.traditional, strokes: (await api('/strokes?char=' + encodeURIComponent('你'))).strokes.length };
})()`);
assert.deepEqual(chinese, { term: '谢谢', traditional: '謝謝', strokes: 7 });
step('the dictionary and the strokes are in the app');

clearTimeout(late);
socket.close();
const gone = new Promise((done) => child.once('exit', done));
child.kill();
await gone;
await wait(500); // Windows lets go of the files a moment later.
rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
console.log('The desktop app works.');
