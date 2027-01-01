import { app } from 'electron';
import { autoUpdater } from 'electron-updater';
import type { Update } from '../core/desktop.ts';

// New versions come from this project's GitHub releases. They download in the
// background and go in when the app closes, or at once when asked.

const now: Update = { state: 'off', version: '' };
export const update = (): Update => now;

export function checkForUpdate(): void {
  if (now.state === 'off' || now.state === 'checking' || now.state === 'downloading' || now.state === 'ready') return;
  now.state = 'checking';
  autoUpdater.checkForUpdates().catch(() => {}); // The error event has it.
}

export function installUpdate(): void {
  if (now.state === 'ready') autoUpdater.quitAndInstall(true, true);
}

/** `wanted` is asked each time, so the setting counts without a restart. */
export function watchForUpdates(wanted: () => boolean): void {
  // Tests run with their own data folder and must not replace themselves.
  if (!app.isPackaged || process.platform !== 'win32' || process.env.LANGUAGE_TOOL_DATA) return;
  now.state = 'idle';
  autoUpdater.logger = { info: () => {}, warn: console.warn, error: console.error };
  autoUpdater.on('update-available', (i) => Object.assign(now, { state: 'downloading', version: i.version }));
  autoUpdater.on('update-not-available', () => (now.state = 'current'));
  autoUpdater.on('update-downloaded', (i) => Object.assign(now, { state: 'ready', version: i.version }));
  autoUpdater.on('error', () => (now.state = 'failed'));
  const look = () => wanted() && checkForUpdate();
  setTimeout(look, 15_000); // Opening the app comes first.
  setInterval(look, 12 * 3_600_000);
}
