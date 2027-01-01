/** What the window around the app can do. In a browser, during development, there is none. */
export interface Desktop {
  version: string;
  update: () => Update;
  checkForUpdate: () => void;
  installUpdate: () => void;
  openFolder: (which: 'data' | 'logs') => void;
}

export interface Update {
  state: 'off' | 'idle' | 'checking' | 'current' | 'downloading' | 'ready' | 'failed';
  /** The version on its way or ready to install. */
  version: string;
}
