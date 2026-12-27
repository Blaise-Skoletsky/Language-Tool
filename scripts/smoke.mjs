// Opens the real desktop app with an empty data folder and walks through the first minutes.
// Pass a path to test a packaged app: node scripts/smoke.mjs "release/win-unpacked/Pentaglot.exe"
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { drive } from './drive.mjs';

const step = (name) => console.log(`${process.uptime().toFixed(1)} s  ${name}`);
const packaged = process.argv[2];
const data = mkdtempSync(join(tmpdir(), 'language-tool-'));
const program = packaged ? resolve(packaged) : (await import('electron')).default;
const { until, send, run, click, errors, end } = await drive(program, packaged ? [] : ['.'], { LANGUAGE_TOOL_DATA: data });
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

const about = await run(`fetch('/api/about').then((r) => r.json())`);
assert.match(about.version, /^\d+\.\d+\.\d+$/);
assert.equal(about.update.state, 'off'); // A test must not replace itself.
assert.match(readFileSync(join(data, 'logs', 'app.log'), 'utf8'), /info Pentaglot \d/);
step('the version and the problem log are there');

await end();
rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
console.log('The desktop app works.');
