import { useState } from 'react';
import type { Language } from '../../core/types.ts';
import { post, put, type AppState } from '../api.ts';
import { useApp } from '../context.ts';
import { AiChoice, SpeechDownload } from './settings.tsx';

const HELLO: Record<string, string> = { zh: '你好', fr: 'Bonjour' };

/** Picks a language. The rest of the setup needs one, so it comes first, and its own text has no translation yet. */
export function PickLanguage({ state, onAdded, onClose }: { state: AppState; onAdded: (l: Language) => void; onClose?: () => void }) {
  const [code, setCode] = useState('');
  const [other, setOther] = useState('');
  const [native, setNative] = useState('en');
  const [script, setScript] = useState<Language['script']>('simplified');
  const [error, setError] = useState('');
  const own = state.catalog.find((c) => c.name.toLowerCase() === other.trim().toLowerCase());
  async function add() {
    try {
      const l = await post<Language>('/languages', code ? { code, nativeCode: native } : own ? { code: own.code, nativeCode: native } : { name: other.trim(), nativeCode: native });
      onAdded(l.code === 'zh' ? await put<Language>(`/languages/${l.id}`, { script }) : l);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <div className="setup">
      <div>
        <h1>Which language do you want to learn?</h1>
        <div className="picks">
          {(['zh', 'fr'] as const).map((c) => (
            <button key={c} className={`pick ${code === c ? 'on' : ''}`} aria-pressed={code === c} onClick={() => (setCode(c), setOther(''))}><span className="hello" lang={c}>{HELLO[c]}</span><b>{c === 'zh' ? 'Chinese' : 'French'}</b></button>
          ))}
        </div>
        {(code || own?.code) === 'zh' && (
          <div className="row wrap"><span>Characters</span>{(['simplified', 'traditional'] as const).map((s) => <button key={s} className="chip" aria-pressed={script === s} onClick={() => setScript(s)}>{s === 'simplified' ? 'Simplified 汉字' : 'Traditional 漢字'}</button>)}</div>
        )}
        <label className="field">Another language<input type="text" list="languages" value={other} onChange={(e) => (setOther(e.target.value), setCode(''))} placeholder="Type any language" /></label>
        <datalist id="languages">{state.catalog.map((c) => <option key={c.code} value={c.name} />)}</datalist>
        <label className="field">Meanings are shown in<select value={native} onChange={(e) => setNative(e.target.value)} style={{ maxWidth: 260 }}>{state.catalog.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></label>
        {error && <p className="error">{error}</p>}
        <div className="row"><button className="btn main big" disabled={!code && !other.trim()} onClick={add}>Continue</button>{onClose && <button className="btn big" onClick={onClose}>Cancel</button>}</div>
      </div>
    </div>
  );
}

/** AI and speech first, because the level test uses both. Each step can wait. */
export function Welcome({ onDone }: { onDone: () => void }) {
  const { lang, home, run, refresh, focus } = useApp();
  const [step, setStep] = useState(0);
  const [band, setBand] = useState(-1);
  const last = home?.level ? 2 : 1;
  if (step < 2) {
    return (
      <div className="setup" key={step}><div>
        <h1>{step === 0 ? 'Connect your AI' : 'Let the app hear and speak'}</h1>
        {step === 0 ? <><p className="soft">It writes decks, talks with you and makes texts at your level. The first lessons, your cards and Anki decks work without it.</p><AiChoice /></> : <SpeechDownload />}
        <button className="btn main big" style={{ justifySelf: 'start' }} onClick={() => (step < last ? setStep(step + 1) : onDone())}>{step < last ? 'Continue' : 'Start learning'}</button>
      </div></div>
    );
  }
  return (
    <div className="setup"><div>
      <h1>How much {lang.name.replace(/ \(.*/, '')} do you know?</h1>
      <div className="picks">
        <button className="pick" onClick={onDone}><b>None yet</b><span className="soft">Start at level 0 with the first lesson.</span></button>
        <button className="pick" onClick={() => (onDone(), focus({ kind: 'placement' }))}><b>Test me</b><span className="soft">About five minutes. It starts with words, then speaking, understanding and writing. One slip won’t set you back.</span></button>
      </div>
      <div className="stack">
        <h2>Or pick your level</h2>
        <p className="soft">The app then counts those words as known. Any you miss later come back as cards.</p>
        <div className="row wrap" style={{ gap: 8 }}>{home!.level!.bands.map((b, i) => <button key={b.label} className="chip" aria-pressed={band === i} title={b.about} onClick={() => setBand(i)}>{b.label}</button>)}</div>
        {band >= 0 && <button className="btn main big" onClick={() => run(async () => (await post(`/languages/${lang.id}/level`, { band }), await refresh(), onDone()))}>Start from {home!.level!.bands[band].label}</button>}
      </div>
    </div></div>
  );
}
