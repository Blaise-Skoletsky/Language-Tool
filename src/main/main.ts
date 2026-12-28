import { join } from 'node:path';
import { app, BrowserWindow, Menu, protocol, session, shell } from 'electron';
import { createApp } from '../core/api.ts';

// The page is served from app://tool. Nothing listens on the network.
const ORIGIN = 'app://tool';

app.setName('Pentaglot');
// The folder keeps the app's first name, so words and progress stay where they are.
app.setPath('userData', process.env.LANGUAGE_TOOL_DATA ?? join(app.getPath('appData'), 'Language Tool'));
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }]);

if (!app.requestSingleInstanceLock()) app.quit();
else {
  let window: BrowserWindow | null = null;
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(() => {
    const root = app.getAppPath();
    const { handle } = createApp({ dataDir: join(app.getPath('userData'), 'data'), root, uiDir: join(root, 'dist', 'ui') });
    protocol.handle('app', (req) => (new URL(req.url).host === 'tool' ? handle(req) : new Response(null, { status: 404 })));

    // The microphone is the only thing the page may ask for.
    const ours = (url: string) => url === ORIGIN || url.startsWith(`${ORIGIN}/`);
    session.defaultSession.setPermissionRequestHandler((_, permission, done, details) =>
      done(permission === 'media' && ours(details.requestingUrl) && !(details as Electron.MediaAccessPermissionRequest).mediaTypes?.includes('video')));
    session.defaultSession.setPermissionCheckHandler((_, permission, origin) => permission === 'media' && ours(origin));

    Menu.setApplicationMenu(null);
    window = new BrowserWindow({
      width: 1280, height: 860, minWidth: 760, minHeight: 600, backgroundColor: '#1b1a19', title: 'Pentaglot', show: false,
      icon: join(root, 'dist', 'ui', 'icon.png'),
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false,
        // Sounds are made in the page. Without this Windows slows them to one a minute while the app is behind another window.
        backgroundThrottling: false },
    });
    window.once('ready-to-show', () => window?.show());
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('https://')) shell.openExternal(url);
      return { action: 'deny' };
    });
    window.webContents.on('will-navigate', (e) => !ours(e.url) && e.preventDefault());
    window.webContents.on('before-input-event', (_, key) => {
      if (key.type === 'keyDown' && key.key === 'F12') window?.webContents.toggleDevTools();
    });
    window.loadURL(`${ORIGIN}/`);
  });
}
