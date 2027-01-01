import { Component, useEffect, type ReactNode } from 'react';
import type { Update } from '../core/desktop.ts';
import { get, post } from './api.ts';
import { useApp, useLoad } from './context.ts';
import { Icon } from './icons.tsx';

const ISSUES = 'https://github.com/Blaise-Skoletsky/Language-Tool/issues/new';

interface Info {
  version: string;
  update: Update;
}

/** The app's version and updates, asked again every `seconds`. */
function useInfo(seconds: number) {
  const { data, again } = useLoad(() => get<Info>('/about'), []);
  useEffect(() => {
    const t = setInterval(again, seconds * 1000);
    return () => clearInterval(t);
  }, []);
  return { data, again };
}

/** Appears in the menu once a new version is on the computer. */
export function UpdateReady() {
  const { run } = useApp();
  const { data } = useInfo(60);
  if (data?.update.state !== 'ready') return null;
  return <button className="nav" title={`Version ${data.update.version} is ready. It also goes in by itself when you close the app.`} onClick={() => run(() => post('/update/install'))}><Icon name="check" /><span>Restart to update</span></button>;
}

export function About() {
  const { state, run } = useApp();
  const { data, again } = useInfo(2);
  if (!data?.version) return null;
  const { state: at, version } = data.update;
  const news = { off: '', idle: '', checking: 'Looking for a new version', current: 'This is the newest version', downloading: `Downloading version ${version}`, ready: `Version ${version} is ready`, failed: 'Could not check for a new version' }[at];
  return (
    <section className="stack">
      <h2>About</h2>
      <div className="row wrap">
        <span>Polyglade {data.version}</span>
        {news && <span className="soft">{news}</span>}
        {at === 'ready' ? <button className="btn main" onClick={() => run(() => post('/update/install'))}>Restart to update</button>
          : at !== 'off' && <button className="btn" disabled={at === 'checking' || at === 'downloading'} onClick={() => run(async () => (await post('/update/check'), again()))}>Check for updates</button>}
      </div>
      <AutoUpdate on={state.settings.autoUpdate !== '0'} />
      <div className="row wrap">
        <a className="btn" href={ISSUES} target="_blank" rel="noreferrer">Report a problem</a>
        <button className="btn" onClick={() => run(() => post('/folder', { which: 'logs' }))}>Open the problem log</button>
        <button className="btn" onClick={() => run(() => post('/folder', { which: 'data' }))}>Open my data</button>
      </div>
      <p className="small soft">Reports are public, so look through the log before you add it. The app copies your words once a day into the backups folder in your data and keeps the last seven copies.</p>
    </section>
  );
}

function AutoUpdate({ on }: { on: boolean }) {
  const { run, reload } = useApp();
  return <label className="tick"><input type="checkbox" checked={on} onChange={(e) => run(async () => (await post('/update/auto', { on: e.target.checked }), await reload()))} /><span>Install new versions automatically</span></label>;
}

/** Shows a way out when a screen breaks, where React would leave the window empty. */
export class Safe extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false };

  static getDerivedStateFromError() {
    return { broken: true };
  }

  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <div className="setup"><div>
        <h1>This screen stopped working</h1>
        <p className="soft">Your words and progress are saved. If it happens again, report it and say what you were doing.</p>
        <div className="row"><button className="btn main big" onClick={() => location.reload()}>Open the app again</button><a className="btn big" href={ISSUES} target="_blank" rel="noreferrer">Report a problem</a></div>
      </div></div>
    );
  }
}
