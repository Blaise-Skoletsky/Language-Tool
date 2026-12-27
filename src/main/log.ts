import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { format } from 'node:util';

/** Writes every problem to a file that a person can send along when something goes wrong. It stays on this computer. */
export function keepLog(dir: string, version: string): void {
  const file = join(dir, 'app.log');
  const write = (kind: string, args: unknown[]) => {
    try {
      appendFileSync(file, `${new Date().toISOString()} ${kind} ${format(...args)}\n`);
    } catch {
      // A full disk must not stop the app.
    }
  };
  try {
    mkdirSync(dir, { recursive: true });
    if (existsSync(file) && statSync(file).size > 1_000_000) renameSync(file, join(dir, 'app-before.log'));
  } catch {
    // The same.
  }
  for (const kind of ['warn', 'error'] as const) {
    const print = console[kind].bind(console);
    console[kind] = (...args: unknown[]) => (print(...args), write(kind, args));
  }
  process.on('uncaughtException', (e) => console.error('Uncaught', e));
  process.on('unhandledRejection', (e) => console.error('Unhandled', e));
  write('info', [`Pentaglot ${version} on ${process.platform} ${process.getSystemVersion?.() ?? ''} ${process.arch}`]);
}
