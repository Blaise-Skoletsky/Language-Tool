import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { app, BrowserWindow, dialog, Menu, protocol, screen, session, shell } from 'electron';
import { stopPrograms } from '../core/ai/cli.ts';
import { createApp } from '../core/api.ts';
import { copies, damaged, restoreCopy } from '../core/backup.ts';
import { keepLog } from './log.ts';
import { checkForUpdate, installUpdate, update, watchForUpdates } from './updates.ts';

// The page is served from app://tool. Nothing listens on the network.
const ORIGIN = 'app://tool';

app.setName('Pentaglot');
// The folder keeps the app's first name, so words and progress stay where they are.
app.setPath('userData', process.env.LANGUAGE_TOOL_DATA ?? join(app.getPath('appData'), 'Language Tool'));
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }]);

const dataDir = join(app.getPath('userData'), 'data');
const logs = join(app.getPath('userData'), 'logs');

/** Opens the word base, or explains what is wrong with it. Without this the app would run on with no window. */
function openApp(root: string): ReturnType<typeof createApp> | null {
  const openFolder = (which: 'data' | 'logs') => {
    const dir = which === 'logs' ? logs : dataDir;
    mkdirSync(dir, { recursive: true });
    shell.openPath(dir);
  };
  const open = () => createApp({
    dataDir, root, uiDir: join(root, 'dist', 'ui'),
    desktop: { version: app.getVersion(), update, checkForUpdate, installUpdate, openFolder },
  });
  try {
    return open();
  } catch (e) {
    console.error('The app could not open its data.', e);
    const [day] = damaged(e) ? copies(dataDir) : [];
    if (day) {
      const choice = dialog.showMessageBoxSync({
        type: 'warning', title: 'Pentaglot', message: 'The file with your words is damaged.', noLink: true, defaultId: 0, cancelId: 1,
        detail: `The app can go back to its copy from ${day}. What you did after that is missing from it. The damaged file is kept.`,
        buttons: ['Go back to the copy', 'Close'],
      });
      if (choice === 1) return null;
      try {
        restoreCopy(dataDir, day);
        return open();
      } catch (again) {
        console.error('The copy could not be used.', again);
      }
    }
    const choice = dialog.showMessageBoxSync({
      type: 'error', title: 'Pentaglot', message: 'Pentaglot could not open your data.', noLink: true, defaultId: 0, cancelId: 0,
      detail: `Restart your computer and check that the disk is not full. Nothing was deleted.\n\n${String((e as Error).message ?? e).slice(0, 300)}`,
      buttons: ['Close', 'Open the folder with the log'],
    });
    if (choice === 1) openFolder('logs');
    return null;
  }
}

/** Removes downloads and AI requests that were cut off when the app last closed. */
function sweep(): void {
  try {
    const models = join(dataDir, 'models');
    for (const f of readdirSync(models, { recursive: true, encoding: 'utf8' })) if (f.endsWith('.part')) rmSync(join(models, f), { force: true });
  } catch {
    // Nothing was downloaded yet.
  }
  rmSync(join(dataDir, 'ai'), { recursive: true, force: true });
}

function openWindow(root: string): BrowserWindow {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  const window = new BrowserWindow({
    width: Math.min(1280, width), height: Math.min(860, height), minWidth: Math.min(760, width), minHeight: Math.min(600, height),
    backgroundColor: '#1b1a19', title: 'Pentaglot', show: false, icon: join(root, 'dist', 'ui', 'icon.png'),
    webPreferences: {
      contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false,
      // Sounds are made in the page. Without this Windows slows them to one a minute while the app is behind another window.
      backgroundThrottling: false,
    },
  });
  const page = window.webContents;
  window.once('ready-to-show', () => window.show());
  page.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  page.on('will-navigate', (e) => !ours(e.url) && e.preventDefault());
  page.on('before-input-event', (_, key) => {
    if (key.type === 'keyDown' && key.key === 'F12') page.toggleDevTools();
  });
  page.on('console-message', (e) => e.level === 'error' && console.error('Page:', e.message, `${e.sourceId}:${e.lineNumber}`));
  // Speech models use a lot of memory. If the page dies, it opens again, but not over and over.
  let last = 0;
  page.on('render-process-gone', (_, { reason, exitCode }) => {
    if (reason === 'clean-exit') return;
    console.error(`The page closed by itself: ${reason} ${exitCode}`);
    if (Date.now() - last > 60_000) page.reload();
    else {
      dialog.showMessageBoxSync({ type: 'error', title: 'Pentaglot', message: 'Pentaglot keeps closing its page.', detail: 'Your words are saved. Close other programs to free memory and open the app again.', buttons: ['Close'] });
      app.quit();
    }
    last = Date.now();
  });
  window.loadURL(`${ORIGIN}/`);
  return window;
}

const ours = (url: string) => url === ORIGIN || url.startsWith(`${ORIGIN}/`);

if (!app.requestSingleInstanceLock()) app.quit();
else {
  keepLog(logs, app.getVersion());
  let window: BrowserWindow | null = null;
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', stopPrograms);
  app.whenReady().then(() => {
    const root = app.getAppPath();
    sweep();
    const tool = openApp(root);
    if (!tool) return app.quit();
    protocol.handle('app', (req) => (new URL(req.url).host === 'tool' ? tool.handle(req) : new Response(null, { status: 404 })));

    // The microphone is the only thing the page may ask for.
    session.defaultSession.setPermissionRequestHandler((_, permission, done, details) =>
      done(permission === 'media' && ours(details.requestingUrl) && !(details as Electron.MediaAccessPermissionRequest).mediaTypes?.includes('video')));
    session.defaultSession.setPermissionCheckHandler((_, permission, origin) => permission === 'media' && ours(origin));

    Menu.setApplicationMenu(null);
    window = openWindow(root);
    watchForUpdates(() => tool.db.setting('autoUpdate') !== '0');
  }).catch((e) => {
    console.error('The app could not start.', e);
    dialog.showErrorBox('Pentaglot could not start', String(e?.message ?? e));
    app.quit();
  });
}
