import { spawn } from 'cross-spawn';
import { spawn as spawnRaw, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { Db, UserError } from '../db.ts';
import type { Provider, ProviderStatus } from '../types.ts';
import { mismatch, type Schema } from './schema.ts';

// All AI work goes through the Claude Code and Codex programs that are already
// installed and signed in on this computer. The app never sees a login token.

export const NAMES: Record<Provider, string> = { claude: 'Claude Code', codex: 'Codex' };
const SYSTEM = 'You are the language tutor inside a vocabulary app. Follow the message exactly and reply only in the requested format.';

export function currentProvider(db: Db): Provider {
  return db.setting('provider') === 'codex' ? 'codex' : 'claude';
}

/** Finds the program on PATH or in the places its installers use. */
export function locate(provider: Provider, custom = '', env = process.env, platform = process.platform): string {
  if (custom && existsSync(custom)) return custom;
  const home = homedir();
  const dirs = (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean);
  const win = platform === 'win32';
  if (win) {
    dirs.push(
      join(home, '.local', 'bin'), join(env.APPDATA ?? join(home, 'AppData', 'Roaming'), 'npm'), join(home, 'scoop', 'shims'),
      join(env.LOCALAPPDATA ?? join(home, 'AppData', 'Local'), 'Programs', 'OpenAI', 'Codex', 'bin'),
      join(env.LOCALAPPDATA ?? join(home, 'AppData', 'Local'), 'Microsoft', 'WinGet', 'Links'),
    );
  } else dirs.push(join(home, '.local', 'bin'), '/usr/local/bin', '/opt/homebrew/bin');
  const names = win ? [`${provider}.exe`, `${provider}.cmd`] : [provider];
  for (const dir of dirs) {
    for (const name of names) {
      const path = join(dir, name);
      try {
        if (statSync(path).isFile()) return path;
      } catch {
        // Not in this folder.
      }
    }
  }
  return '';
}

/** API keys would bill per use in place of the subscription, so the tools never get them. */
export function subscriptionEnv(env = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  const keep = new Set(['CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_GIT_BASH_PATH']);
  for (const [k, v] of Object.entries(env)) {
    const key = k.toUpperCase();
    if (!keep.has(key) && /^(ANTHROPIC_|CLAUDECODE$|CLAUDE_CODE_|OPENAI_|CODEX_API_KEY$|ELECTRON_RUN_AS_NODE$)/.test(key)) continue;
    out[k] = v;
  }
  return out;
}

interface Output {
  code: number | null;
  stdout: string;
  stderr: string;
}

const running = new Set<ChildProcess>();

function stop(child: ChildProcess): void {
  // On Windows a .cmd shim starts a child of its own, which must stop too.
  if (process.platform === 'win32' && child.pid) spawnRaw('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }).on('error', () => {});
  else child.kill();
}

/** Called when the app closes, so that no request goes on using the plan for an answer nobody reads. */
export function stopPrograms(): void {
  for (const child of running) stop(child);
}

/** One run of a tool in a folder of its own. */
interface Job {
  cwd: string;
  ms: number;
  /** Settles once the program has closed, which can be after its answer was used. */
  closed: Promise<void>;
}

/** Runs a program to its end, or only until `enough` finds the answer in what it printed. It then closes by itself. */
function execute(path: string, args: string[], input: string, cwd: string, ms: number, job?: Job, enough?: (stdout: string) => boolean): Promise<Output> {
  return new Promise((resolve, reject) => {
    const child = spawn(path, args, { cwd, env: subscriptionEnv(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    running.add(child);
    let stdout = '';
    let stderr = '';
    let late = false;
    let ended = () => {};
    if (job) job.closed = new Promise((r) => (ended = r));
    const timer = setTimeout(() => {
      late = true;
      stop(child);
    }, ms);
    child.stdout!.setEncoding('utf8').on('data', (d) => {
      stdout += d;
      // Closing takes the tools about half a second more, sometimes longer.
      if (enough && String(d).includes('\n') && enough(stdout)) resolve({ code: null, stdout, stderr });
    });
    child.stderr!.setEncoding('utf8').on('data', (d) => (stderr += d));
    child.stdin!.on('error', () => {}); // The program may exit before it reads everything.
    child.on('error', (e) => {
      clearTimeout(timer);
      running.delete(child);
      ended();
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      running.delete(child);
      ended();
      if (late) reject(new UserError('The AI took too long to answer. Try again, or ask for something shorter.', 504));
      else resolve({ code, stdout, stderr });
    });
    child.stdin!.end(input);
  });
}

function requirePath(db: Db, provider: Provider): string {
  const path = locate(provider, db.setting(`${provider}Path`));
  if (!path) throw new UserError(`${NAMES[provider]} is not installed on this computer. Open Settings to set it up.`, 503);
  return path;
}

export async function providerStatus(db: Db, provider: Provider): Promise<ProviderStatus> {
  const path = locate(provider, db.setting(`${provider}Path`));
  if (!path) return { installed: false, signedIn: false, subscription: false, detail: 'Not installed', path: '', model: '' };
  const model = provider === 'claude' && !db.setting('claudeModel').trim() ? 'Newest Sonnet' : (await modelFor(db, provider, path)) || 'Chosen by Codex';
  try {
    const out = await execute(path, provider === 'claude' ? ['auth', 'status'] : ['login', 'status'], '', tmpdir(), 30_000);
    if (provider === 'claude') {
      const s = JSON.parse(out.stdout);
      const subscription = !!s.loggedIn && (/claude\.?ai|oauth/i.test(s.authMethod ?? '') || !!s.subscriptionType);
      const plan = s.subscriptionType ? ` (${s.subscriptionType} plan)` : '';
      return { installed: true, signedIn: !!s.loggedIn, subscription, detail: s.loggedIn ? `Signed in${plan}` : 'Not signed in', path, model };
    }
    const text = `${out.stdout}\n${out.stderr}`;
    const signedIn = /logged in/i.test(text) && !/not logged in/i.test(text);
    return { installed: true, signedIn, subscription: signedIn && /chatgpt/i.test(text), detail: signedIn ? 'Signed in' : 'Not signed in', path, model };
  } catch {
    return { installed: true, signedIn: false, subscription: false, detail: 'Installed, but it did not report its sign-in', path, model };
  }
}

// The install commands that Anthropic and OpenAI give for Windows.
const INSTALL: Record<Provider, string> = { claude: 'irm https://claude.ai/install.ps1 | iex', codex: 'irm https://chatgpt.com/codex/install.ps1 | iex' };

/** Runs the maker's own installer in a window where the person can follow it. */
export function openInstaller(provider: Provider): { command: string; opened: boolean } {
  const command = INSTALL[provider];
  if (process.platform !== 'win32') return { command, opened: false };
  const child = spawnRaw('cmd.exe', ['/d', '/c', `start "Install ${NAMES[provider]}" powershell -NoExit -NoProfile -ExecutionPolicy Bypass -Command "${command}"`], {
    detached: true, stdio: 'ignore', windowsVerbatimArguments: true, windowsHide: true, env: subscriptionEnv(),
  });
  child.on('error', () => {});
  child.unref();
  return { command, opened: true };
}

/** Opens the tool's own sign-in in a terminal window. */
export function openLogin(db: Db, provider: Provider): { command: string; opened: boolean } {
  const path = requirePath(db, provider);
  const args = provider === 'claude' ? 'auth login' : 'login';
  const command = `${provider} ${args}`;
  if (process.platform !== 'win32') return { command, opened: false };
  const child = spawnRaw('cmd.exe', ['/d', '/c', `start "Sign in to ${NAMES[provider]}" cmd /k ""${path}" ${args}"`], {
    detached: true, stdio: 'ignore', windowsVerbatimArguments: true, env: subscriptionEnv(),
  });
  child.on('error', () => {});
  child.unref();
  return { command, opened: true };
}

export interface Ask {
  prompt: string;
  schema: Schema;
  /** Lets the model search the web. Off for everything except finding real texts. */
  web?: boolean;
  /** Use less thinking, for replies in a live conversation. */
  quick?: boolean;
  /** Several texts at once take longer to write than anything else. */
  long?: boolean;
  /** Says whether an answer is right, while the learner waits. Uses the fastest model, and the answer as soon as it is there. */
  check?: boolean;
}

/** Replies in a conversation and simple lists come fast. Lessons and texts, which are kept, get more thought. */
const effort = (req: Ask) => (req.quick || req.check ? 'low' : 'medium');

/** The newest Sol, or Luna, in the list that Codex keeps of the models of this account, or empty when it gives none. */
export function newest(catalog: string, family: 'sol' | 'luna'): string {
  try {
    const found = (JSON.parse(catalog).models as { slug?: string; visibility?: string }[]).flatMap((m) => {
      const v = m.visibility !== 'hide' && /^gpt-(\d+)(?:\.(\d+))?-(sol|luna)$/.exec(m.slug ?? '');
      return v && v[3] === family ? [{ slug: m.slug!, rank: Number(v[1]) * 1000 + Number(v[2] ?? 0) }] : [];
    });
    return found.sort((a, b) => b.rank - a.rank)[0]?.slug ?? '';
  } catch {
    return '';
  }
}

/** The model set by hand, or else the newest Sonnet or Sol. Claude Code moves "sonnet" along by itself. Codex is asked once a day. */
export async function modelFor(db: Db, provider: Provider, path: string): Promise<string> {
  const chosen = db.setting(`${provider}Model`).trim();
  if (chosen) return chosen;
  return provider === 'claude' ? 'sonnet' : newestCodex(db, path, 'sol');
}

/**
 * The model that checks answers: set by hand, or else the usual Claude model or the newest Luna.
 * Haiku was no faster than Sonnet at low effort, because it thinks before every answer, and it was less exact.
 */
async function checkModelFor(db: Db, provider: Provider, path: string): Promise<string> {
  const chosen = db.setting(`${provider}CheckModel`).trim();
  if (chosen) return chosen;
  return (provider === 'codex' && (await newestCodex(db, path, 'luna'))) || modelFor(db, provider, path);
}

async function newestCodex(db: Db, path: string, family: 'sol' | 'luna'): Promise<string> {
  const key = { sol: 'newestSol', luna: 'newestLuna' } as const;
  const today = new Date().toDateString();
  const [day, kept] = db.setting(key[family]).split('|');
  if (day === today) return kept;
  const out = await execute(path, ['debug', 'models'], '', tmpdir(), 30_000).catch(() => null);
  // Without an answer Codex uses the model it recommends.
  const found = (f: 'sol' | 'luna') => newest(out?.stdout ?? '', f) || db.setting(key[f]).split('|')[1] || '';
  for (const f of ['sol', 'luna'] as const) db.setSetting(key[f], `${today}|${found(f)}`);
  return found(family);
}

export async function ask<T>(db: Db, req: Ask): Promise<T> {
  const provider = currentProvider(db);
  const path = requirePath(db, provider);
  const model = await modelFor(db, provider, path);
  const fast = req.check ? await checkModelFor(db, provider, path) : model;
  try {
    return await askModel<T>(db, provider, path, fast, req);
  } catch (e) {
    // A plan or an older program may not have the fast model. Signing in, limits and long waits would only fail again.
    if (fast === model || (e instanceof UserError && [401, 429, 504].includes(e.status))) throw e;
    return askModel<T>(db, provider, path, model, req);
  }
}

async function askModel<T>(db: Db, provider: Provider, path: string, model: string, req: Ask): Promise<T> {
  // An empty folder, so the tools find no project instructions to follow.
  const parent = join(db.dir, 'ai');
  mkdirSync(parent, { recursive: true });
  const cwd = mkdtempSync(join(parent, 'job-'));
  const job: Job = { cwd, ms: req.long ? 480_000 : req.web ? 300_000 : 180_000, closed: Promise.resolve() };
  try {
    const value = provider === 'claude' ? await askClaude(path, job, model, req) : await askCodex(path, job, model, req);
    const bad = mismatch(value, req.schema);
    if (bad) throw new UserError(`${NAMES[provider]} sent an answer the app could not read (${bad}). Try again.`, 502);
    return value as T;
  } catch (e) {
    if (e instanceof UserError) throw e;
    throw new UserError(`${NAMES[provider]} could not be started. Check it in Settings.`, 502);
  } finally {
    const clear = () => rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
    // Windows keeps the folder of a running program, so a check that is done early is cleared up later.
    if (req.check) job.closed.then(clear).catch(() => {});
    else clear();
  }
}

/** The line with the final result, once it has been printed whole. */
const resultLine = (stdout: string) => stdout.split('\n').slice(0, -1).find((l) => /^\{.*"type":"result"/.test(l) && isResult(l));

function isResult(line: string): boolean {
  try {
    return JSON.parse(line).type === 'result';
  } catch {
    return false;
  }
}

async function askClaude(path: string, job: Job, model: string, req: Ask): Promise<unknown> {
  const tools = req.web ? 'WebSearch' : '';
  const args = [
    '-p', ...(req.check ? ['--output-format', 'stream-json', '--verbose'] : ['--output-format', 'json']), '--json-schema', JSON.stringify(req.schema), '--system-prompt', SYSTEM, '--tools', tools,
    '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence', '--model', model, '--effort', effort(req),
  ];
  if (req.web) args.push('--allowedTools', 'WebSearch');
  const out = await execute(path, args, req.prompt, job.cwd, job.ms, job, req.check ? (s) => !!resultLine(s) : undefined);
  let reply: any;
  try {
    reply = JSON.parse((req.check && resultLine(out.stdout)) || out.stdout);
    if (Array.isArray(reply)) reply = reply.findLast((m: any) => m.type === 'result');
  } catch {
    throw failure('claude', out.stderr || out.stdout);
  }
  if (!reply || reply.is_error) throw failure('claude', String(reply?.result ?? out.stderr));
  return reply.structured_output ?? looseJson(String(reply.result ?? ''));
}

async function askCodex(path: string, job: Job, model: string, req: Ask): Promise<unknown> {
  const schema = join(job.cwd, 'schema.json');
  const reply = join(job.cwd, 'reply.json');
  writeFileSync(schema, JSON.stringify(req.schema));
  const args = [
    'exec', '--json', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '--sandbox', 'read-only', '--output-schema', schema,
    '--output-last-message', reply, '-c', `web_search=${req.web ? 'live' : 'disabled'}`,
  ];
  if (model) args.push('--model', model);
  args.push('-c', `model_reasoning_effort=${effort(req)}`);
  args.push('-');
  const out = await execute(path, args, `${SYSTEM}\nDo not run commands or read files.\n\n${req.prompt}`, job.cwd, job.ms, job, req.check ? (s) => !!readEvents(s.slice(0, s.lastIndexOf('\n'))).answer : undefined);
  const events = readEvents(out.stdout);
  // Codex can finish an answer and still report a problem while closing, so the answer decides.
  const answer = (!req.check && existsSync(reply) && readFileSync(reply, 'utf8').trim()) || events.answer;
  if (answer) return looseJson(answer);
  throw failure('codex', events.problem || out.stderr || `it closed with code ${out.code} and no answer`);
}

/** Reads the final answer and the last problem from the events that `codex exec --json` prints, one on each line. */
export function readEvents(stdout: string): { answer: string; problem: string } {
  const out = { answer: '', problem: '' };
  for (const line of stdout.split('\n')) {
    let e: any;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e?.type === 'item.completed' && e.item?.type === 'agent_message') out.answer = String(e.item.text ?? '');
    const problem = e?.type === 'turn.failed' ? e.error?.message : e?.type === 'error' ? e.message : null;
    if (problem) out.problem = apiMessage(String(problem));
  }
  return out;
}

/** Some problems arrive as the service's own JSON, with the readable part inside. */
function apiMessage(text: string): string {
  try {
    const m = JSON.parse(text);
    return String(m.error?.message ?? m.message ?? text);
  } catch {
    return text;
  }
}

function looseJson(text: string): unknown {
  const body = text.match(/```(?:json)?\s*([\s\S]*?)```/)?.[1] ?? text;
  try {
    return JSON.parse(body);
  } catch {
    throw new UserError('The AI answered in a form the app could not read. Try again.', 502);
  }
}

export function failure(provider: Provider, raw: string): UserError {
  const name = NAMES[provider];
  if (/not logged in|\/login|log ?in again|401|unauthori[sz]ed|authentication|sign in/i.test(raw)) {
    return new UserError(`You are not signed in to ${name}. Open Settings and choose Sign in.`, 401);
  }
  if (/usage limit|rate limit|limit reached|hit your limit|429|quota/i.test(raw)) {
    return new UserError(`Your ${name} plan has reached its usage limit for now. Wait for it to reset, or switch to the other AI in Settings.`, 429);
  }
  const lines = raw.trim().split('\n').filter(Boolean);
  const last = lines.findLast((l) => /error/i.test(l)) ?? lines.at(-1) ?? 'no details were given';
  return new UserError(`${name} stopped with a problem: ${last.slice(0, 300)}`, 502);
}
