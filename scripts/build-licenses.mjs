// Writes dist/licenses.txt: the licence of every package whose code or fonts end up
// inside the app. MIT, ISC, Apache and OFL all ask that these texts go along with copies.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

// What src/ imports. Everything these need is found from here.
const ROOTS = [
  '@fontsource-variable/atkinson-hyperlegible-next', '@fontsource-variable/gabarito', '@huggingface/transformers', '@mozilla/readability', 'cross-spawn',
  'espeak-ng', 'fflate', 'hanzi-writer', 'hanzi-writer-data', 'linkedom', 'onnxruntime-web', 'opencc-js', 'pinyin-pro', 'react', 'react-dom', 'ts-fsrs',
  ...['electron-updater'].filter((name) => existsSync(join('node_modules', name))),
];
// Transformers.js uses these outside a browser only, so they are not in the app.
const LEFT_OUT = new Set(['onnxruntime-node', 'sharp']);

const mit = (owner) => `MIT License

Copyright (c) ${owner}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

// Work that is in the app but does not come from a package.
const OTHERS = [
  ['complete-hsk-vocabulary (word lists)', 'https://github.com/drkameleon/complete-hsk-vocabulary', mit('2026 Yanis Zafirópulos')],
  ['Supertonic example code (text preparation)', 'https://github.com/supertone-inc/supertonic', mit('2026 Supertone Inc.')],
];

/** The folder of a package, as seen from the package that needs it. */
function folder(name, from) {
  for (const dir of createRequire(join(from, 'x.js')).resolve.paths(name) ?? []) {
    if (existsSync(join(dir, name, 'package.json'))) return join(dir, name);
  }
  return null;
}

function licenceText(dir) {
  const files = readdirSync(dir).filter((f) => /^(licen[cs]e|copying|notice|third_party|arphicpl)/i.test(f) && statSync(join(dir, f)).isFile());
  return files.map((f) => readFileSync(join(dir, f), 'utf8').trim()).join('\n\n');
}

const parts = new Map();
const waiting = ROOTS.map((name) => [name, resolve('.')]);
while (waiting.length) {
  const [name, from] = waiting.pop();
  const dir = folder(name, from);
  if (!dir) throw new Error(`${name} is not installed. Run npm ci first.`);
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const title = `${name} ${pkg.version}`;
  if (parts.has(title)) continue;
  const owner = typeof pkg.author === 'string' ? pkg.author : pkg.author?.name;
  const site = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url ?? pkg.homepage ?? '';
  // Some packages leave their text out, and only name the licence.
  const text = licenceText(dir) || (pkg.license === 'MIT' ? mit(owner || `the authors of ${name}`) : `License: ${pkg.license}. ${owner ? `Copyright ${owner}.` : ''}`);
  parts.set(title, [title, site, text]);
  for (const need of Object.keys(pkg.dependencies ?? {})) if (!LEFT_OUT.has(need) && !need.startsWith('@types/')) waiting.push([need, dir]);
}

const all = [...[...parts.values()].sort((a, b) => a[0].localeCompare(b[0])), ...OTHERS];
const line = '='.repeat(78);
const out = resolve('dist/licenses.txt');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `Licences of the software inside this app. Data, voices and recordings are in THIRD-PARTY.md.\nElectron and Chromium have their own files next to this one.\n\n${all.map(([title, site, text]) => `${line}\n${title}\n${site}\n${line}\n\n${text}\n`).join('\n')}`);
console.log(`dist/licenses.txt: ${all.length} licences`);
