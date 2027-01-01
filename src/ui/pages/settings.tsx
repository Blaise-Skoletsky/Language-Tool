import { useEffect, useState } from 'react';
import type { ProviderStatus, Side } from '../../core/types.ts';
import { del, get, post, put, type Home } from '../api.ts';
import { About } from '../about.tsx';
import { sideName, useApp, useLoad, useStored } from '../context.ts';
import { T, useLabels } from '../label.tsx';
import { Icon } from '../icons.tsx';
import { Dialog, Waiting } from '../parts.tsx';
import { VOICES, voiceSize } from '../../shared/voices.ts';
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
  // Installing and signing in happen in another window, so look again on the way back.
  useEffect(() => {
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, []);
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
              {s?.installed && <span className="small soft">Model: {s.model}</span>}
              {s && !s.installed && (
                <>
                  <button className="btn" onClick={() => run(async () => {
                    const r = await post<{ command: string; opened: boolean }>('/ai/install', { provider: p });
                    toast(r.opened ? 'Wait until the window that opened says it is done, then come back here to sign in.' : `Run "${r.command}" in PowerShell, then press Check again.`);
                  })}>Install it</button>
                  <a className="small" href={names[p][2]} target="_blank" rel="noreferrer">What this installs</a>
                </>
              )}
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
  const size = Math.round((250 + voiceSize(lang.code)) / 50) * 50;
  return (
    <div className="stack wide">
      <p className="soft">Your voice is checked on this computer and never sent anywhere. Real recordings are used where they exist{VOICES[lang.code] ? ', and a computer voice fills the gaps' : ''}.</p>
      {at ? <><div className="bar"><i style={{ width: `${at.total ? (100 * at.loaded) / at.total : 2}%` }} /></div><span className="small soft">{at.total ? `${mb(at.loaded)} of ${mb(at.total)} MB` : 'Starting'}</span></>
        : ready ? <span className="row" style={{ color: 'var(--right)' }}><Icon name="check" /> {VOICES[lang.code] ? `Speech is ready for ${lang.name}` : `The app can hear you in ${lang.name}`}</span>
        : <button className="btn main" onClick={start}>Download speech, about {size} MB</button>}
    </div>
  );
}

export function Settings() {
  const { state, lang, home, run, reload, refresh, addLanguage } = useApp();
  useEffect(() => void reload(), []); // The number of AI requests used today changes in the background.
  const save = useSetting();
  const [fx, setFx] = useStored('effects', true);
  const [ending, setEnding] = useState<'delete' | 'restart' | null>(null);
  const s = state.settings;
  const sides: Side[] = ['written', 'reading', 'meaning', 'sound', 'picture'];
  const change = (body: object) => run(async () => (await put(`/languages/${lang.id}`, body), await reload(), await refresh()));
  const level = (band: number) => run(async () => (await post(`/languages/${lang.id}/level`, { band }), await refresh()));
  const { focus } = useApp();
  const { mode } = useLabels();
  return (
    <div className="page">
      <h1><T>Settings</T></h1>
      <section className="stack">
        <h2>AI</h2>
        <AiChoice />
        <label className="row wrap">Prepare lessons, texts and listening in the background
          <select value={s.stockLimit || '10'} onChange={(e) => save({ stockLimit: e.target.value })} style={{ width: 270 }}><option value="0">Never</option><option value="5">Whole units, few extras</option><option value="10">Whole units, some extras</option><option value="25">Whole units, many extras</option></select>
        </label>
        <p className="small soft">{state.budget.used} AI requests today. A unit takes about 6 to 9, once: its words, grammar, 16 sentences, 5 texts, a conversation and a search for real texts. The next unit is made when you have three lessons left. Extras fill gaps between units, and stop at {state.settings.stockLimit || 10} requests a day. Everything is saved on this computer.</p>
        <details className="wide">
          <summary className="soft">Advanced</summary>
          <div className="grid2" style={{ paddingTop: 14 }}>
            {([['claudeModel', 'Claude model', 'Newest Sonnet'], ['codexModel', 'Codex model', 'Newest Sol'], ['claudeCheckModel', 'Claude model that checks answers', 'Same as the Claude model'], ['codexCheckModel', 'Codex model that checks answers', 'Newest Luna'], ['claudePath', 'Where Claude Code is installed', 'Found automatically'], ['codexPath', 'Where Codex is installed', 'Found automatically']] as const).map(([key, label, hint]) => (
              <label key={key} className="field">{label}<input type="text" defaultValue={s[key]} placeholder={hint} onBlur={(e) => e.target.value !== s[key] && save({ [key]: e.target.value.trim() })} /></label>
            ))}
          </div>
        </details>
      </section>
      <section className="stack">
        <h2>{lang.name}</h2>
        {lang.code === 'zh' && <div className="row wrap"><span><T>Characters</T></span>{(['simplified', 'traditional'] as const).map((x) => <button key={x} className="chip" aria-pressed={lang.script === x} onClick={() => change({ script: x })}>{x === 'simplified' ? 'Simplified 汉字' : 'Traditional 漢字'}</button>)}</div>}
        <div className="stack" style={{ gap: 6 }}>
          <label className="row wrap"><T>Language of the app</T>
            <select value={mode} onChange={(e) => save({ immersion: { off: '0', words: '', all: '2' }[e.target.value]! })} style={{ width: 330 }}>
              <option value="words">{lang.name.replace(/ \(.*/, '')}, as I learn the words</option><option value="off">Always {lang.native}</option><option value="all">All in {lang.name.replace(/ \(.*/, '')} now</option>
            </select>
          </label>
          <span className="small soft">Buttons, labels and later the meanings of words change over once you have answered every word in them well several times. Point at one to see it in {lang.native}. Right-click it to turn it back, or click it if it is plain text.</span>
        </div>
        <label className="row"><T>New words a day</T><input type="number" min={0} max={500} defaultValue={lang.newPerDay} key={lang.id} onBlur={(e) => change({ newPerDay: Number(e.target.value) })} /></label>
        <div className="stack" style={{ gap: 8 }}>
          <span>Sides you want to master. A card starts from one at random and asks for the rest.</span>
          <div className="row wrap" style={{ gap: 8 }}>
            {sides.map((side) => <button key={side} className="chip" aria-pressed={lang.sides.includes(side)} onClick={() => change({ sides: lang.sides.includes(side) ? lang.sides.filter((x) => x !== side) : [...lang.sides, side] })}><T>{sideName(lang, side)}</T></button>)}
          </div>
        </div>
        {home?.level && (
          <div className="row wrap">
            <label className="row"><T>Level</T><select value={home.level.reached} onChange={(e) => level(Number(e.target.value))} style={{ width: 200 }}><option value={-1}>Level 0</option>{home.level.bands.map((b, i) => <option key={b.label} value={i}>{b.label}</option>)}</select></label>
            <button className="btn" onClick={() => focus({ kind: 'placement' })}><T>Take the level test</T></button>
          </div>
        )}
      </section>
      <section className="stack">
        <h2><T>Sound</T></h2>
        <SpeechDownload />
        <label className="row">Speech recognition<select value={s.speechModel || 'small'} onChange={(e) => save({ speechModel: e.target.value })} style={{ width: 260 }}><option value="small">More accurate</option><option value="base">Faster, for older computers</option></select></label>
        <label className="tick"><input type="checkbox" checked={s.autoplay !== '0'} onChange={(e) => save({ autoplay: e.target.checked ? '1' : '0' })} /><T>Play sounds by themselves</T></label>
        <label className="tick"><input type="checkbox" checked={s.quiet === '1'} onChange={(e) => save({ quiet: e.target.checked ? '1' : '0' })} /><span>Start in quiet mode<br /><span className="small soft">For when you can’t speak or listen. Those sides wait until you can.</span></span></label>
        <label className="tick"><input type="checkbox" checked={fx} onChange={(e) => (setFx(e.target.checked), (effects.on = e.target.checked))} /><T>Sound effects</T></label>
      </section>
      <section className="stack">
        <h2><T>Languages</T></h2>
        <p className="soft"><T>Each language keeps its own words, level, lessons and texts.</T></p>
        <ul className="list">
          {state.languages.map((l) => (
            <li key={l.id}><b className="grow">{l.name}</b>{l.id === lang.id ? <span className="soft"><T>Learning now</T></span> : <button className="btn" onClick={() => save({ language: String(l.id) })}><T>Switch to it</T></button>}</li>
          ))}
        </ul>
        <button className="btn" onClick={addLanguage}><Icon name="plus" /> <T>Add a language</T></button>
        <details>
          <summary className="soft">Restart or delete {lang.name}</summary>
          <div className="row wrap" style={{ paddingTop: 14 }}><button className="btn danger" onClick={() => setEnding('restart')}>Restart from level 0</button><button className="btn danger" onClick={() => setEnding('delete')}>Delete {lang.name}</button></div>
        </details>
      </section>
      <About />
      <section className="stack small soft">
        <h3>Where things come from</h3>
        <p>Your words, progress and voice stay on this computer. What you write, say in a conversation or ask for goes as text to the AI you chose, and words are looked up on the sites named here.</p>
        <p>Recordings of Chinese: Audio-CMN (CC BY-SA 4.0, 2015), Chen Wang, Yue Tan, Nicolas Vion, Hugo Pierre Lopez. Other recordings and photos: volunteers on Wikimedia Commons, Lingua Libre and Tatoeba. Edit a word to see who made its recording and picture.</p>
        <p>Computer voices: Kokoro, Supertonic 3 by Supertone, and Piper. Speech recognition: Whisper. Example sentences: Tatoeba (CC BY 2.0 FR). Chinese dictionary: CC-CEDICT (CC BY-SA 4.0). HSK lists: complete-hsk-vocabulary, after the 2026 standard. Other definitions: Wiktionary (CC BY-SA 4.0). French word list: Lexique 3.83 (CC BY-SA 4.0). Other word lists: wordfreq by Robyn Speer (CC BY-SA 4.0). Stroke order: Make Me a Hanzi and Hanzi Writer, from fonts by Arphic Technology. Cards are timed with FSRS.</p>
        <p><a href="https://github.com/Blaise-Skoletsky/Language-Tool/blob/main/THIRD-PARTY.md" target="_blank" rel="noreferrer">The full list, with every licence</a></p>
      </section>
      {ending && <Ending action={ending} onClose={() => setEnding(null)} />}
    </div>
  );
}

/** Three steps before progress is gone: what would be lost, a second question, and a phrase to type. */
function Ending({ action, onClose }: { action: 'delete' | 'restart'; onClose: () => void }) {
  const { lang, home, run, reload, refresh, toast, go } = useApp();
  const [step, setStep] = useState(0);
  const [typed, setTyped] = useState('');
  const name = lang.name.replace(/ \(.*/, '');
  const phrase = `${action} my ${name}`;
  const words = home ? home.counts.learning + home.counts.confident + home.counts.known : 0;
  const finish = () => run(async () => {
    if (action === 'delete') await del(`/languages/${lang.id}`, { confirm: typed });
    else await post(`/languages/${lang.id}/restart`, { confirm: typed });
    onClose();
    toast(action === 'delete' ? `${name} was deleted.` : `${name} starts again from level 0.`);
    await reload();
    await refresh();
    go('today');
  });
  return (
    <Dialog title={['Are you sure?', 'Really sure?', 'Last step'][step]} onClose={onClose}>
      {step === 0 && <p>{action === 'delete'
        ? `This deletes everything in ${name}: your ${words.toLocaleString('en')} started words, all decks, your level, lessons, texts and conversations.`
        : `This takes ${name} back to level 0. Your ${words.toLocaleString('en')} started words become new again, and your lessons, checkpoints, texts and conversations are cleared. Your decks and coins stay.`}</p>}
      {step === 1 && <p>There is no button to undo this. If you only want a break, you can switch to another language and come back to {name} at any time.</p>}
      {step === 2 && <label className="field">Type “{phrase}” to {action === 'delete' ? 'delete it' : 'start over'}<input type="text" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" /></label>}
      <div className="row wrap">
        <button className="btn main" onClick={onClose}>Keep my progress</button>
        {step < 2 ? <button className="btn danger" onClick={() => setStep(step + 1)}>{step ? 'Yes, I am sure' : 'Continue'}</button>
          : <button className="btn danger" disabled={typed.trim().toLowerCase() !== phrase.toLowerCase()} onClick={finish}>{action === 'delete' ? `Delete ${name} for good` : `Restart ${name}`}</button>}
      </div>
    </Dialog>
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
            {[['', 'Charcoal', 'Plain dark grey'], ['theme:lake', 'Lake', 'Dark blue']].map(([id, name, about]) => (
              <li key={id}><div className="grow"><h3>{name}</h3><span className="small soft">{about}</span></div><button className="btn" disabled={theme === id} onClick={() => save({ theme: id })}>{theme === id ? 'In use' : 'Use'}</button></li>
            ))}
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
