// Loaded before the app in check-speech.mjs: its window goes straight to the taskbar.
require('electron').app.on('browser-window-created', (_, window) => {
  window.show = () => window.minimize();
});
