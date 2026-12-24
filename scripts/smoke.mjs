// Opens the real desktop app with an empty data folder and walks through the first minutes.
// Pass a path to test a packaged app: node scripts/smoke.mjs "release/win-unpacked/Language Tool.exe"
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from 'playwright-core';

const data = mkdtempSync(join(tmpdir(), 'language-tool-'));
mkdirSync('test-output', { recursive: true });
const packaged = process.argv[2];
const step = (name) => console.log(`${(process.uptime()).toFixed(1)} s  ${name}`);
setTimeout(() => {
  console.error('Gave up after 90 seconds.');
  process.exit(1);
}, 90_000).unref();
step('starting');
const app = await _electron.launch({
  ...(packaged ? { executablePath: packaged } : {}),
  args: [...(process.platform === 'linux' ? ['--no-sandbox'] : []), '--use-fake-device-for-media-stream', ...(packaged ? [] : ['.'])],
  env: { ...process.env, LANGUAGE_TOOL_DATA: data },
});
const child = app.process();
try {
  const page = await app.firstWindow();
  step('window open');
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.click('.pick:has-text("French")');
  await page.click('text=Continue');
  await page.click('.pick:has-text("None yet")');
  await page.click('.setup >> text=Continue');
  await page.click('text=Start learning');
  await page.click('text=Start lesson');
  await page.waitForSelector('.bigterm:has-text("bonjour")');
  await page.screenshot({ path: 'test-output/lesson.png' });

  step('lesson open');
  const facts = await page.evaluate(async () => ({
    isolated: crossOriginIsolated,
    node: typeof globalThis.require,
    mic: await navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => s.getTracks().length, (e) => e.name),
    camera: await navigator.mediaDevices.getUserMedia({ video: true }).then(() => 'allowed', () => 'refused'),
    outside: await fetch('https://example.com').then(() => 'allowed', () => 'refused'),
  }));
  step(JSON.stringify(facts));
  assert.deepEqual(facts, { isolated: true, node: 'undefined', mic: 1, camera: 'refused', outside: 'refused' });
  assert.deepEqual(errors, []);
  console.log('The desktop app opens, starts a lesson and can use the microphone.');
} finally {
  step('closing');
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 10_000))]);
  child.kill();
  rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.exit();
