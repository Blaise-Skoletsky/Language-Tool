// Times the check of a spoken word in the real app, with a recording as the microphone. Run npm run build first.
// It makes no sound, and its window is opened minimized.
// Usage: npm run check:speech [folder that holds the downloaded speech models]
// The recording is 你 from audio-cmn by Yue Tan (CC BY-SA).
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import electron from 'electron';

const ENDS = 1556; // The word ends this many milliseconds into the recording.
const data = mkdtempSync(join(tmpdir(), 'language-tool-speech-'));
if (process.argv[2]) cpSync(process.argv[2], join(data, 'data', 'models'), { recursive: true });
const wav = resolve(import.meta.dirname, '../test/fixtures/ni.wav');
const child = spawn(electron, ['-r', resolve(import.meta.dirname, 'out-of-the-way.cjs'), '.', '--remote-debugging-port=0', '--mute-audio', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}%noloop`, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])],
  { env: { ...process.env, LANGUAGE_TOOL_DATA: data }, stdio: ['ignore', 'ignore', 'pipe'] });
let log = '';
child.stderr.on('data', (d) => (log += d));
let code = 1;
// A test that is cut off must not leave its window open.
process.on('exit', () => child.kill());
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(1));
try {
  const until = async (what, get, seconds = 30) => {
    for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(100)) {
      const found = await get();
      if (found) return found;
    }
    throw new Error(`Waited ${seconds} seconds for ${what}.\n${log.slice(-2000)}`);
  };
  const port = await until('the app', () => log.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)?.[1]);
  const page = await until('the window', () => fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json(), () => []).then((all) => all.find((p) => p.type === 'page' && p.url.startsWith('app://'))));
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((done) => (socket.onopen = done));
  let id = 0;
  const send = (method, params) => new Promise((done) => {
    const mine = ++id;
    const answer = ({ data: raw }) => {
      const m = JSON.parse(raw);
      if (m.id !== mine) return;
      socket.removeEventListener('message', answer);
      done(m.result);
    };
    socket.addEventListener('message', answer);
    socket.send(JSON.stringify({ id: mine, method, params }));
  });
  const run = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }))?.result?.value;
  const click = (text) => until(`"${text}"`, () => run(`(() => { const b = [...document.querySelectorAll('button:not(:disabled)')].find((b) => b.innerText.includes(${JSON.stringify(text)})); b?.click(); return !!b; })()`));
  await click('Chinese');
  // Whichever word the lesson asks for, the answer is compared with the one in the recording.
  await run(`localStorage.setItem('speech-zh-small', 'true'); window.real = fetch; window.fetch = (u, o) => real(/words\\/\\d+\\/expect/.test(u) ? '/api/languages/1/expect?term=' + encodeURIComponent('你') : u, o); 1`);
  for (const text of ['Continue', 'Continue', 'Continue', 'None yet', 'Start lesson']) {
    await click(text);
    await wait(300);
  }
  await until('the speaking step', async () => {
    if (await run(`!!document.querySelector('.mic')`)) return true;
    await run(`(() => { const n = document.querySelector('.card ~ .btn.main.big'); n ? n.click() : document.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true })); window.dispatchEvent(new KeyboardEvent('keydown', { key: document.querySelector('.choices') ? '1' : 'Enter' })); })()`);
    return wait(400);
  });
  await wait(process.argv[2] ? 15_000 : 180_000); // The models load, or are downloaded first.
  const took = await run(`new Promise((done) => {
    let from = 0;
    const timer = setInterval(() => {
      if (!from && document.querySelector('.mic.live')) from = performance.now();
      if (document.querySelector('.ask.correct, .ask.wrong') || (from && performance.now() - from > 20000)) {
        clearInterval(timer);
        done({ ms: Math.round(performance.now() - from), right: !!document.querySelector('.ask.correct') });
      }
    }, 5);
    document.querySelector('.mic').click();
  })`);
  console.log(`${took.right ? 'Right' : 'NOT RECOGNIZED'}, ${took.ms - ENDS} ms after the word ended, of which 300 ms is waiting for quiet.`);
  code = took.right ? 0 : 1;
  socket.close();
} catch (e) {
  console.error(e.message);
}
child.kill();
await wait(1000);
rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
process.exit(code);
