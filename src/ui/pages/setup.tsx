import { useState } from 'react';
import type { Language, QuizItem } from '../../core/types.ts';
import { post, put, type AppState } from '../api.ts';
import { useApp, useKeys, useLoad, tag, glyphs } from '../context.ts';
import { Cue, T } from '../label.tsx';
import { FocusScreen, Waiting } from '../parts.tsx';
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

/** Level, AI and speech, each of which can wait. */
export function Welcome({ onDone }: { onDone: () => void }) {
  const { lang, home, run, refresh, focus } = useApp();
  const [step, setStep] = useState(home?.level ? 0 : 1);
  const [band, setBand] = useState(-1);
  const next = () => (step < 2 ? setStep(step + 1) : onDone());
  if (step === 0 && home?.level) {
    return (
      <div className="setup"><div>
        <h1>How much {lang.name.replace(/ \(.*/, '')} do you know?</h1>
        <div className="picks">
          <button className="pick" onClick={next}><b>None yet</b><span className="soft">Start at level 0 with the first lesson.</span></button>
          <button className="pick" onClick={() => (focus({ kind: 'placement' }), setStep(1))}><b>Test me</b><span className="soft">A few minutes of multiple choice. It stops when it gets too hard.</span></button>
        </div>
        <div className="stack">
          <h2>Or pick your level</h2>
          <p className="soft">The app then counts those words as known. Any you miss later come back as cards.</p>
          <div className="row wrap" style={{ gap: 8 }}>{home.level.bands.map((b, i) => <button key={b.label} className="chip" aria-pressed={band === i} title={b.about} onClick={() => setBand(i)}>{b.label}</button>)}</div>
          {band >= 0 && <button className="btn main big" onClick={() => run(async () => (await post(`/languages/${lang.id}/level`, { band }), await refresh(), next()))}>Start from {home.level.bands[band].label}</button>}
        </div>
      </div></div>
    );
  }
  return (
    <div className="setup"><div>
      <h1>{step === 1 ? 'Connect your AI' : 'Let the app hear and speak'}</h1>
      {step === 1 ? <><p className="soft">It writes decks, talks with you and makes texts at your level. The first lessons, your cards and Anki decks work without it.</p><AiChoice /></> : <SpeechDownload />}
      <button className="btn main big" style={{ justifySelf: 'start' }} onClick={next}>{step === 1 ? 'Continue' : 'Start learning'}</button>
    </div></div>
  );
}

export function Placement() {
  const { lang, focus, run, refresh, reward } = useApp();
  const { data, error } = useLoad(() => post<QuizItem[]>(`/languages/${lang.id}/placement`), [lang.id]);
  const [answers, setAnswers] = useState<{ term: string; band: number; correct: boolean }[]>([]);
  const [result, setResult] = useState<{ band: number; level: { label: string } } | null>(null);
  const item = data?.[answers.length];
  const close = () => focus(null);
  async function answer(i: number) {
    if (!item || !data || result) return;
    const all = [...answers, { term: item.term, band: item.band, correct: i === item.answer }];
    setAnswers(all);
    // A level is over as soon as it can no longer be passed, and the test stops there.
    const own = all.filter((a) => a.band === item.band);
    const size = data.filter((d) => d.band === item.band).length;
    const failed = own.filter((a) => !a.correct).length / size > 0.3;
    if (!failed && all.length < data.length) return;
    const out = await run(() => post<NonNullable<typeof result>>(`/languages/${lang.id}/placement/done`, { answers: failed ? [...all, ...data.slice(all.length).filter((d) => d.band === item.band).map((d) => ({ term: d.term, band: d.band, correct: false }))] : all }));
    if (!out) return;
    setResult(out);
    reward(0, true);
    refresh();
  }
  useKeys((e) => {
    if (e.key === 'Escape') close();
    else if (item && !result && item.choices[Number(e.key) - 1] !== undefined) answer(Number(e.key) - 1);
  });
  return (
    <FocusScreen onClose={close} progress={result ? 1 : data ? answers.length / data.length : 0}>
      {error && <p className="error">{error}</p>}
      {!data && !error && <Waiting>Preparing the test</Waiting>}
      {result ? (
        <div className="win"><div className="emoji">🧭</div><h1>You’re at {result.level.label}</h1><p className="soft">{result.band < 0 ? 'Start from the first lesson.' : 'Words up to there count as known. Ones you missed come back as cards.'} You can change your level in Settings.</p><button className="btn main big" onClick={close}><T>Continue</T></button></div>
      ) : item && (
        <>
          <h2><Cue>What does this mean?</Cue></h2>
          <div className="card"><div className="face" style={{ minHeight: 180 }}><div className="bigterm" lang={tag(lang)}>{glyphs(lang, item.term)}</div>{item.reading && <div className="reading">{item.reading}</div>}</div></div>
          <div className="choices">{item.choices.map((c, i) => <button key={i} className="btn" onClick={() => answer(i)}><kbd>{i + 1}</kbd>{c}</button>)}</div>
          <button className="btn bare" onClick={() => answer(-1)}><T>I don’t know</T></button>
        </>
      )}
    </FocusScreen>
  );
}
