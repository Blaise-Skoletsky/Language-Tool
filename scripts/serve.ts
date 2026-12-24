// Serves the built app to a browser on this computer, for development and testing.
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { createApp } from '../src/core/api.ts';

const root = resolve(import.meta.dirname, '..');
const port = Number(process.env.PORT ?? 4173);
const { handle } = createApp({ dataDir: process.env.DATA_DIR ?? join(root, '.data'), root, uiDir: join(root, 'dist', 'ui') });

createServer(async (req, res) => {
  const body = ['GET', 'HEAD'].includes(req.method!) ? undefined : (Readable.toWeb(req) as ReadableStream);
  const out = await handle(new Request(`http://127.0.0.1:${port}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, body, duplex: 'half' } as RequestInit));
  res.writeHead(out.status, Object.fromEntries(out.headers));
  if (out.body) Readable.fromWeb(out.body as never).on('error', () => res.destroy()).pipe(res);
  else res.end();
}).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}`));
