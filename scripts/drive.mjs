// Starts the desktop app and lets a test script press its buttons and run code in its page.
import { spawn } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';

export async function drive(program, args, env = {}) {
  const child = spawn(program, [...args, '--remote-debugging-port=0', '--use-fake-device-for-media-stream', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], { env: { ...process.env, ...env }, stdio: ['ignore', 'inherit', 'pipe'] });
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

  /** Resolves when the app has closed, by itself or because `kill` is set. */
  async function end(kill = true) {
    const gone = child.exitCode === null ? new Promise((done) => child.once('exit', done)) : null;
    if (kill) {
      socket.close();
      child.kill();
    }
    await gone;
    clearTimeout(late);
    await wait(500); // Windows lets go of the files a moment later.
  }
  return { until, send, run, click, errors, end };
}
