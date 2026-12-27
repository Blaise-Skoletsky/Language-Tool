// Runs check-ai.ts, check-answers.ts or check-media.ts inside Electron, so it uses the same Node version as the app.
import { spawnSync } from 'node:child_process';
import electron from 'electron';
import { build } from 'esbuild';

const [name, ...args] = process.argv.slice(2);
const outfile = `dist/check-${name}.mjs`;
await build({
  entryPoints: [`scripts/check-${name}.ts`], outfile, bundle: true, platform: 'node', format: 'esm', target: 'node24', logLevel: 'warning',
  banner: { js: "import { createRequire as makeRequire } from 'node:module'; const require = makeRequire(import.meta.url);" },
});
const { status } = spawnSync(electron, [outfile, ...args], { stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
process.exit(status ?? 1);
