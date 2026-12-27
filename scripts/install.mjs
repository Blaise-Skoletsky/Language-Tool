// Installs the packaged app on Windows the way a new person would, updates it from a stand-in for the release page,
// checks what is there, and removes it again.
// It is made for the build machine. On your own computer it would replace the Pentaglot you use, so it asks for CI.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { drive } from './drive.mjs';

if (process.platform !== 'win32' || !process.env.CI) throw new Error('This runs only on the Windows build machine.');
const setup = readdirSync('release').find((f) => /^Pentaglot-Setup-.*\.exe$/.test(f));
const run = (path, args) => {
  const r = spawnSync(path, args, { stdio: 'inherit' });
  assert.equal(r.status, 0, `${path} closed with ${r.status} ${r.error ?? ''}`);
};
run(join('release', setup), ['/S']);

const programs = join(process.env.LOCALAPPDATA, 'Programs');
const home = readdirSync(programs).map((d) => join(programs, d)).find((d) => existsSync(join(d, 'Pentaglot.exe')));
assert.ok(home, `Pentaglot is not in ${programs}`);
console.log(`Installed in ${home}`);
const shortcut = join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Pentaglot.lnk');
assert.ok(existsSync(shortcut), 'It is not in the Start menu');
run(process.execPath, ['scripts/smoke.mjs', join(home, 'Pentaglot.exe')]);

// The same installer, offered as version 99. The app must find it, download it and put it in by itself.
const server = createServer((req, res) => {
  const name = decodeURIComponent(new URL(req.url, 'http://x').pathname.slice(1));
  if (name === 'latest.yml') return res.end(readFileSync('release/latest.yml', 'utf8').replace(/^version: .*/m, 'version: 99.0.0'));
  if (name === setup) return res.end(readFileSync(join('release', setup)));
  res.writeHead(404).end();
}).listen(0, '127.0.0.1');
await new Promise((done) => server.once('listening', done));
writeFileSync(join(home, 'resources', 'app-update.yml'), `provider: generic\nurl: http://127.0.0.1:${server.address().port}\nupdaterCacheDirName: pentaglot-test\n`);
const program = join(home, 'Pentaglot.exe');
const before = statSync(program).birthtimeMs;
const tool = await drive(program, []);
const state = () => tool.run(`fetch('/api/about').then((r) => r.json()).then((a) => a.update)`);
assert.equal((await state()).state, 'idle');
await tool.run(`fetch('/api/update/check', { method: 'POST' }).then(() => true)`);
await tool.until('the update to download', async () => {
  const now = await state();
  assert.notEqual(now.state, 'failed', readFileSync(join(process.env.APPDATA, 'Language Tool', 'logs', 'app.log'), 'utf8'));
  return now.state === 'ready' && now.version === '99.0.0';
});
console.log('The update was downloaded.');
tool.run(`fetch('/api/update/install', { method: 'POST' }).then(() => true)`).catch(() => {});
await tool.end(false);
for (let i = 0; i < 120 && !(existsSync(program) && statSync(program).birthtimeMs !== before); i++) await wait(500);
assert.ok(existsSync(program) && statSync(program).birthtimeMs !== before, 'The update did not replace the app');
const open = () => spawnSync('tasklist', ['/FI', 'IMAGENAME eq Pentaglot.exe'], { encoding: 'utf8' }).stdout.includes('Pentaglot.exe');
for (let i = 0; i < 60 && !open(); i++) await wait(500);
assert.ok(open(), 'The app did not open again after the update');
// Read only now: the installer opens the app when it has written every file, and holds them until then.
assert.match(readFileSync(join(home, 'resources', 'app-update.yml'), 'utf8'), /provider: github/);
console.log('The update went in and the app opened again.');
await wait(3000);
spawnSync('taskkill', ['/IM', 'Pentaglot.exe', '/T', '/F']);
await wait(1000);
server.close();

run(join(home, 'Uninstall Pentaglot.exe'), ['/S']);
// The uninstaller goes on in a copy of itself, and removes the shortcut after the app.
for (let i = 0; i < 60 && (existsSync(program) || existsSync(shortcut)); i++) await wait(500);
assert.ok(!existsSync(program), 'The uninstaller left the app behind');
assert.ok(!existsSync(shortcut), 'The uninstaller left the shortcut behind');
console.log('Installing and uninstalling work.');
