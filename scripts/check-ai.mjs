// Runs check-ai.ts inside Electron, so it uses the same Node version as the app. Usage: npm run check:ai claude zh
import { spawnSync } from 'node:child_process';
import electron from 'electron';
import { build } from 'esbuild';

await build({
  entryPoints: ['scripts/check-ai.ts'], outfile: 'dist/check-ai.mjs', bundle: true, platform: 'node', format: 'esm', target: 'node24', logLevel: 'warning',
  banner: { js: "import { createRequire as makeRequire } from 'node:module'; const require = makeRequire(import.meta.url);" },
});
const { status } = spawnSync(electron, ['dist/check-ai.mjs', ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
process.exit(status ?? 1);
