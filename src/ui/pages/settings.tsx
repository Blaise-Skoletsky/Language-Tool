import { useState } from 'react';
import type { ProviderStatus, Side } from '../../core/types.ts';
import { del, get, post, put, type Home } from '../api.ts';
import { sideName, useApp, useLoad, useStored } from '../context.ts';
import { Icon } from '../icons.tsx';
import { Dialog, Waiting } from '../parts.tsx';
import { effects, onDownload, prepareSpeech, speech } from '../speech.ts';

export function useSetting() {
  const { run, reload } = useApp();
  return (values: Record<string, string>) => run(async () => (await put('/settings', values), await reload()));
}

/** Chooses between Claude and Codex and shows whether each is ready. */
export function AiChoice() {
  const { state, run, toast } = useApp();
  const save = useSetting();
  const { data, again } = useLoad(() => get<Record<'claude' | 'codex', ProviderStatus>>('/ai/status'), []);
  const names = { claude: ['Claude Code', 'Claude Pro or Max', 'https://code.claude.com/docs/en/setup'], codex: ['Codex', 'ChatGPT Plus or Pro', 'https://developers.openai.com/codex/cli'] } as const;
  return (
    <div className="stack wide">
      <div className="picks wide">
        {(['claude', 'codex'] as const).map((p) => {
          const s = data?.[p];
          return (
            <div key={p} className={`pick ${state.provider === p ? 'on' : ''}`} style={{ cursor: 'default', alignContent: 'start', justifyItems: 'start', gap: 10 }}>
              <label className="tick"><input type="radio" name="provider" checked={state.provider === p} onChange={() => save({ provider: p })} /><b>{names[p][0]}</b></label>
              <span className="small soft">Uses your {names[p][1]} plan. No API key.</span>
              {!s ? <span className="small soft">Checking</span> : (
                <span className="small" style={{ color: s.signedIn && s.subscription ? 'var(--right)' : 'var(--reading)' }}>{s.detail}</span>
              )}
              {s && !s.installed && <a className="small" href={names[p][2]} target="_blank" rel="noreferrer">How to install it</a>}
              {s?.installed && !(s.signedIn && s.subscription) && (
                <button className="btn" onClick={() => run(async () => {
                  const r = await post<{ command: string; opened: boolean }>('/ai/login', { provider: p });
                  toast(r.opened ? 'Finish signing in in the window that opened, then press Check again.' : `Run "${r.command}" in a terminal, then press Check again.`);
                })}>Sign in</button>
              )}
            </div>
          );
        })}
      </div>
      <button className="btn bare" onClick={again}>Check again</button>
    </div>
  );
}

export function SpeechDownload() {
  const { lang, toast } = useApp();
  const [ready, setReady] = useStored(`speech-${lang.code}-${speech.size}`, false);
  const [at, setAt] = useState<{ loaded: number; total: number } | null>(null);
  async function start() {
    const off = onDownload(setAt);
    setAt({ loaded: 0, total: 0 });
    try {
      await prepareSpeech(lang.code);
      setReady(true);
    } catch {
      toast('The download did not finish. Check your internet connection and try again.', true);
    }
    off();
    setAt(null);
  }
  const mb = (n: number) => Math.round(n / 1e6);
  return (
    <div className="stack wide">
      <p className="soft">Your voice is checked on this computer and never sent anywhere. Real recordings are used where they exist, and a computer voice fills the gaps.</p>
      {at ? <><div className="bar"><i style={{ width: `${at.total ? (100 * at.loaded) / at.total : 2}%` }} /></div><span className="small soft">{at.total ? `${mb(at.loaded)} of ${mb(at.total)} MB` : 'Starting'}</span></>
        : ready ? <span className="row" style={{ color: 'var(--right)' }}><Icon name="check" /> Speech is ready for {lang.name}</span>
        : <button className="btn main" onClick={start}>Download speech, about 400 MB</button>}
    </div>
  );
}

export function Settings() {
  const { state, lang, home, run, reload, refresh } = useApp();
  const save = useSetting();
  const [fx, setFx] = useStored('effects', true);
  const [removing, setRemoving] = useState(false);
  const s = state.settings;
  const sides: Side[] = ['written', 'reading', 'meaning', 'sound', 'picture'];
  const change = (body: object) => run(async () => (await put(`/languages/${lang.id}`, body), await reload(), await refresh()));
  const level = (band: number) => run(async () => (await post(`/languages/${lang.id}/level`, { band }), await refresh()));
  const { focus } = useApp();
  return (
    <div className="page">
      <h1>Settings</h1>
      <section className="stack">
        <h2>AI</h2>
        <AiChoice />
        <details className="wide">
          <summary className="soft">Advanced</summary>
          <div className="grid2" style={{ paddingTop: 14 }}>
            {([['claudeModel', 'Claude model', 'sonnet'], ['codexModel', 'Codex model', 'Codex default'], ['claudePath', 'Where Claude Code is installed', 'Found automatically'], ['codexPath', 'Where Codex is installed', 'Found automatically']] as const).map(([key, label, hint]) => (
              <label key={key} className="field">{label}<input type="text" defaultValue={s[key]} placeholder={hint} onBlur={(e) => e.target.value !== s[key] && save({ [key]: e.target.value.trim() })} /></label>
            ))}
          </div>
        </details>
      </section>
      <section className="stack">
        <h2>{lang.name} cards</h2>
        <label className="row">New words a day<input type="number" min={0} max={500} defaultValue={lang.newPerDay} key={lang.id} onBlur={(e) => change({ newPerDay: Number(e.target.value) })} /></label>
        <div className="stack" style={{ gap: 8 }}>
          <span>Sides you want to master. A card starts from one at random and asks for the rest.</span>
          <div className="row wrap" style={{ gap: 8 }}>
            {sides.map((side) => <button key={side} className="chip" aria-pressed={lang.sides.includes(side)} onClick={() => change({ sides: lang.sides.includes(side) ? lang.sides.filter((x) => x !== side) : [...lang.sides, side] })}>{sideName(lang, side)}</button>)}
          </div>
        </div>
        {home?.level && (
          <div className="row wrap">
            <label className="row">Level<select value={home.level.reached} onChange={(e) => level(Number(e.target.value))} style={{ width: 200 }}><option value={-1}>Level 0</option>{home.level.bands.map((b, i) => <option key={b.label} value={i}>{b.label}</option>)}</select></label>
            <button className="btn" onClick={() => focus({ kind: 'placement' })}>Take the level test</button>
          </div>
        )}
      </section>
      <section className="stack">
        <h2>Sound</h2>
        <SpeechDownload />
        <label className="row">Speech recognition<select value={s.speechModel || 'small'} onChange={(e) => save({ speechModel: e.target.value })} style={{ width: 260 }}><option value="small">More accurate</option><option value="base">Faster, for older computers</option></select></label>
        <label className="tick"><input type="checkbox" checked={s.autoplay !== '0'} onChange={(e) => save({ autoplay: e.target.checked ? '1' : '0' })} />Play sounds by themselves</label>
        <label className="tick"><input type="checkbox" checked={s.quiet === '1'} onChange={(e) => save({ quiet: e.target.checked ? '1' : '0' })} /><span>Start in quiet mode<br /><span className="small soft">For when you can’t speak or listen. Those sides wait until you can.</span></span></label>
        <label className="tick"><input type="checkbox" checked={fx} onChange={(e) => (setFx(e.target.checked), (effects.on = e.target.checked))} />Sound effects</label>
      </section>
      <section className="stack">
        <h2>Languages</h2>
        <button className="btn danger" onClick={() => setRemoving(true)}>Remove {lang.name}</button>
      </section>
      <section className="stack small soft">
        <h3>Where things come from</h3>
        <p>Your data stays on this computer. Chinese syllable and word recordings: audio-cmn by Yue Tan and Chen Wang (CC BY-SA). Other recordings and photos: Wikimedia Commons and Tatoeba, with each author named on the picture or in the file. HSK lists follow the 2026 standard, with meanings from CC-CEDICT (CC BY-SA). Word frequencies: wordfreq (CC BY-SA). Speech: Whisper and Kokoro.</p>
      </section>
      {removing && (
        <Dialog title={`Remove ${lang.name}?`} onClose={() => setRemoving(false)}>
          <p>This deletes your {lang.name} words, decks, progress, texts and conversations from this computer. It can’t be undone.</p>
          <div className="row"><button className="btn danger" onClick={() => run(async () => (await del(`/languages/${lang.id}`), setRemoving(false), await reload()))}>Remove {lang.name}</button><button className="btn main" onClick={() => setRemoving(false)}>Keep it</button></div>
        </Dialog>
      )}
    </div>
  );
}

export function Shop({ onClose }: { onClose: () => void }) {
  const { run, reload, refresh, state } = useApp();
  const save = useSetting();
  const { data, again } = useLoad(() => get<{ items: { id: string; name: string; about: string; price: number }[] } & Home['wallet']>('/shop'), []);
  const theme = state.settings.theme;
  return (
    <Dialog title="Spend coins" onClose={onClose}>
      {!data ? <Waiting>Opening</Waiting> : (
        <>
          <p className="row"><span className="coin" /> You have {data.coins}</p>
          <ul className="list">
            <li><div className="grow"><h3>Lake</h3><span className="small soft">The first look</span></div><button className="btn" disabled={!theme} onClick={() => save({ theme: '' })}>{theme ? 'Use' : 'In use'}</button></li>
            {data.items.map((i) => {
              const own = data.owned.includes(i.id);
              return (
                <li key={i.id}>
                  <div className="grow"><h3>{i.name}</h3><span className="small soft">{i.about}{i.id === 'freeze' && data.freezes > 0 ? `. You have ${data.freezes}` : ''}</span></div>
                  {own ? <button className="btn" disabled={theme === i.id} onClick={() => save({ theme: i.id })}>{theme === i.id ? 'In use' : 'Use'}</button>
                    : <button className="btn main" disabled={data.coins < i.price} onClick={() => run(async () => (await post('/shop', { id: i.id }), again(), await reload(), await refresh()))}><span className="coin" /> {i.price}</button>}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Dialog>
  );
}
