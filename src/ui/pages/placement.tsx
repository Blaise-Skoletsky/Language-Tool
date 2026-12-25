import { useEffect, useRef, useState } from 'react';
import type { TestAnswer, TestItem, TestStage } from '../../core/types.ts';
import { post } from '../api.ts';
import { glyphs, sideName, tag, useApp, useKeys } from '../context.ts';
import { Icon } from '../icons.tsx';
import { T } from '../label.tsx';
import { Burst, FocusScreen, MicButton, SoundButton, Waiting, type Answer } from '../parts.tsx';
import { chime, clip, say, speechReady, stopSound } from '../speech.ts';
import { SpeechDownload } from './settings.tsx';

type Reply = { item: TestItem; stage: TestStage } | { band: number };
type Result = TestAnswer['result'];

const PARTS: [TestStage, string][] = [['words', 'Words'], ['speaking', 'Speaking'], ['understanding', 'Understanding'], ['writing', 'Writing']];
const PART: Record<TestItem['kind'], TestStage> = { word: 'words', say: 'speaking', read: 'understanding', hear: 'understanding', write: 'writing' };

/** The level test: words first, then speaking, understanding and writing. Each answer is shown as right or wrong. */
export function Placement() {
  const { lang, home, focus, run, refresh, reward } = useApp();
  const [answers, setAnswers] = useState<TestAnswer[]>([]);
  const [without, setWithout] = useState<TestStage[]>([]);
  const [now, setNow] = useState<{ item: TestItem; stage: TestStage } | null>(null);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ band: number; level: { label: string } } | null>(null);
  const [asked, setAsked] = useState(0);
  const close = () => (stopSound(), focus(null), refresh());

  async function load(all: TestAnswer[], skip: TestStage[]) {
    setError('');
    setNow(null);
    try {
      const reply = await post<Reply>(`/languages/${lang.id}/placement`, { answers: all, without: skip, deaf: !speechReady(lang.code) });
      if ('item' in reply) {
        setNow(reply);
        setAsked((n) => n + 1);
        return;
      }
      setResult(await post(`/languages/${lang.id}/placement/done`, { answers: all }));
      reward(0, true);
      refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  useEffect(() => void load([], []), [lang.id]);

  function next(result: Result) {
    const { kind, id, band, meaning } = now!.item;
    const all = [...answers, { kind, id, band, meaning, result }];
    setAnswers(all);
    load(all, without);
  }
  function leaveOut() {
    const skip = [...without, now!.stage];
    setWithout(skip);
    load(answers, skip);
  }
  const change = (band: number) => run(async () => {
    await post(`/languages/${lang.id}/level`, { band });
    setResult({ band, level: { label: band < 0 ? 'level 0' : bands[band].label } });
    refresh();
  });

  const bands = home?.level?.bands ?? [];
  const stage = now?.stage === 'check' ? 'words' : now?.stage;
  const reached = PARTS.findIndex(([p]) => p === stage);
  const missed = answers.filter((a) => a.result === 'wrong' && a.kind === 'word');
  return (
    <FocusScreen onClose={close} progress={result ? 1 : Math.min(0.96, answers.length / 24)}>
      {!result && (
        <ol className="parts">
          {PARTS.map(([p, name], i) => <li key={p} aria-current={p === stage ? 'step' : undefined} className={i < reached || answers.some((a) => PART[a.kind] === p) ? 'had' : ''}><T>{name}</T></li>)}
        </ol>
      )}
      {error && <div className="win"><p className="error">{error}</p><button className="btn main" onClick={() => load(answers, without)}><T>Try again</T></button></div>}
      {!now && !error && !result && <Waiting>{answers.length ? 'Next question' : 'Preparing the test'}</Waiting>}
      {now && <Question key={asked} item={now.item} check={now.stage === 'check'} onDone={next} onLeave={leaveOut} />}
      {result && (
        <div className="win">
          <div className="emoji">🧭</div>
          <h1>{result.band < 0 ? 'You’re starting fresh' : `You’re at ${result.level.label}`}</h1>
          <p className="soft">{result.band < 0 ? 'Start from the first lesson.' : 'This comes from all your answers together. Words up to there count as known, and your roadmap starts from there.'}</p>
          <div className="row wrap" style={{ justifyContent: 'center', gap: 22 }}>
            {PARTS.map(([p, name]) => {
              const own = answers.filter((a) => PART[a.kind] === p && a.result !== 'skip');
              return own.length > 0 && <span key={p}><T>{name}</T> <b>{own.filter((a) => a.result === 'right').length} / {own.length}</b></span>;
            })}
          </div>
          {missed.length > 0 && <div className="row wrap" style={{ justifyContent: 'center' }}>{missed.map((a) => <span key={a.id} className="chip" style={{ cursor: 'default' }}><span lang={tag(lang)}>{glyphs(lang, a.id)}</span> <span className="soft">{a.meaning}</span></span>)}</div>}
          <button className="btn main big" onClick={close}><T>Continue</T></button>
          <div className="stack" style={{ justifyItems: 'center', gap: 8 }}>
            <p className="small soft"><T>Doesn’t feel right? Pick your level yourself.</T></p>
            <div className="row wrap" style={{ gap: 8, justifyContent: 'center' }}>{bands.map((b, i) => <button key={b.label} className="chip" aria-pressed={result.band === i} title={b.about} onClick={() => change(i)}>{b.label}</button>)}</div>
          </div>
        </div>
      )}
    </FocusScreen>
  );
}

const ASK: Record<TestItem['kind'], string> = {
  word: 'What does this mean?', read: 'What does this mean?', hear: 'What did you hear?', say: 'How do you say this?', write: 'How would you write this?',
};

function Question({ item, check, onDone, onLeave }: { item: TestItem; check: boolean; onDone: (r: Result) => void; onLeave: () => void }) {
  const { lang, run } = useApp();
  const [picked, setPicked] = useState<number | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [note, setNote] = useState('');
  const [heard, setHeard] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  /** The app can't tell whether the sentence is right, so the learner compares. */
  const [unsure, setUnsure] = useState(false);
  const mic = useRef<(() => void) | null>(null);
  const play = (rate = 1) => say(item.text, lang, { word: item.kind === 'word' || item.kind === 'say', reading: item.reading, rate });
  useEffect(() => {
    if (item.kind === 'hear') play();
    else if (speechReady(lang.code) && item.kind !== 'write') clip(item.text, lang, { word: item.kind !== 'read', reading: item.reading }).catch(() => {});
  }, []);

  function settle(r: Result) {
    setResult(r);
    if (r !== 'skip') chime(r);
    if (r !== 'skip' && item.kind === 'say') play().catch(() => {});
  }
  function pick(i: number) {
    if (result) return;
    setPicked(i);
    settle(i === item.answer ? 'right' : 'wrong');
  }
  async function said(text: string, fits: boolean) {
    const a = await run(() => post<Answer>(`/languages/${lang.id}/said`, { term: item.text, reading: item.reading, heard: text, fits }));
    if (!a) return;
    setHeard(a.heard || text);
    if (a.verdict === 'correct') settle('right');
    else chime('wrong');
  }
  async function wrote() {
    if (!typed.trim() || busy || result) return;
    setBusy(true);
    const g = await run(() => post<{ right: boolean | null; note: string }>(`/languages/${lang.id}/placement/grade`, { text: item.text, meaning: item.meaning, answer: typed }));
    setBusy(false);
    if (!g) return;
    setNote(g.note);
    if (g.right === null) setUnsure(true);
    else settle(g.right ? 'right' : 'wrong');
  }
  useKeys((e) => {
    if (e.key === 'Enter' && result) (e.preventDefault(), onDone(result));
    else if (e.key === ' ' && item.kind === 'say' && !result) (e.preventDefault(), mic.current?.());
    else if (item.choices[Number(e.key) - 1] !== undefined) pick(Number(e.key) - 1);
  });

  const single = item.kind === 'word' || item.kind === 'say';
  const shows = item.kind === 'word' || item.kind === 'read' || !!result || unsure || (item.kind === 'say' && lang.code === 'zh') || (item.kind === 'say' && heard !== null);
  const needsSpeech = item.kind === 'say' && !speechReady(lang.code);
  return (
    <>
      <h2><T>{ASK[item.kind]}</T></h2>
      {check && <p className="soft"><T>A few more words, to be sure of your level.</T></p>}
      <div className={`card ${result === 'right' ? 'right' : result === 'wrong' ? 'shake' : ''}`}>
        <div className="face" style={{ minHeight: 190 }}>
          {item.kind === 'hear' && <button className="sound-big" aria-label="Play again" onClick={() => play()}><Icon name="sound" /></button>}
          {(item.kind === 'say' || item.kind === 'write') && <div className="mean">{item.meaning}</div>}
          {item.kind === 'say' && !shows && <div className="soft">It starts with “{[...item.text][0]}”</div>}
          {shows && <div className="row" style={{ justifyContent: 'center' }}>
            <div className={`bigterm ${single ? '' : 'long'}`} lang={tag(lang)}>{glyphs(lang, item.text)}</div>
            {result && speechReady(lang.code) && <SoundButton onPlay={play} />}
          </div>}
          {item.reading && (item.kind === 'word' || (shows && result)) && <div className="reading">{item.reading}</div>}
          {result && item.kind !== 'say' && item.kind !== 'write' && <div className="mean">{item.meaning}</div>}
        </div>
      </div>
      {result === 'right' && <Burst count={14} y="38%" />}
      <div aria-live="polite">{result && result !== 'skip' && <p className={`verdict ${result}`}><T>{result === 'right' ? 'Correct' : 'Not quite'}</T>{note && <span className="soft"> {note}</span>}</p>}</div>

      {item.choices.length > 0 && (
        <div className="choices">
          {item.choices.map((c, i) => <button key={i} className={`btn ${result ? (i === item.answer ? 'yes' : i === picked ? 'no' : '') : ''}`} disabled={!!result} onClick={() => pick(i)}><kbd>{i + 1}</kbd>{c}</button>)}
        </div>
      )}
      {item.choices.length > 0 && !result && <button className="btn bare" onClick={() => settle('wrong')}><T>I don’t know</T></button>}

      {needsSpeech && !result && <div className="panel stack" style={{ maxWidth: 560 }}><SpeechDownload /></div>}
      {item.kind === 'say' && !result && !needsSpeech && (
        <div className="ask now"><MicButton lang={lang.code} control={mic} expect={`/languages/${lang.id}/expect?term=${encodeURIComponent(item.text)}`} onHeard={said} />
          <div aria-live="polite">{heard === null ? <span style={{ fontWeight: 600 }}>Say it in {sideName(lang, 'written') && lang.name.replace(/ \(.*/, '')}</span> : <><b>That didn’t come through as the word</b><div className="small soft">Heard: {heard || 'nothing'}. The app can mishear, so this doesn’t count against you.</div></>}</div>
        </div>
      )}
      {item.kind === 'say' && !result && (
        <div className="row wrap" style={{ justifyContent: 'center' }}>
          {heard !== null && <button className="btn" onClick={() => settle('skip')}><T>I know this word</T></button>}
          <button className="btn" onClick={() => settle('wrong')}><T>I don’t know</T></button>
          <button className="btn bare" onClick={onLeave}><T>Skip speaking</T></button>
        </div>
      )}

      {item.kind === 'write' && (
        <form className="stack" style={{ width: 'min(560px, 100%)', justifyItems: 'stretch' }} onSubmit={(e) => (e.preventDefault(), wrote())}>
          <textarea rows={2} autoFocus value={typed} readOnly={!!result || unsure} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && !result && (e.preventDefault(), e.stopPropagation(), wrote())} lang={tag(lang)} aria-label="Your answer"
            placeholder={lang.code === 'zh' ? 'Pinyin or characters. Accents are optional' : 'Accents are optional'} />
          {!result && !unsure && <div className="row wrap" style={{ justifyContent: 'center' }}>
            <button className="btn main big" disabled={!typed.trim() || busy}><T>{busy ? 'Checking' : 'Check'}</T></button>
            <button type="button" className="btn" onClick={() => settle('wrong')}><T>I don’t know</T></button>
            <button type="button" className="btn bare" onClick={onLeave}><T>Skip writing</T></button>
          </div>}
          {unsure && !result && <div className="row wrap" style={{ justifyContent: 'center' }}>
            <span className="soft"><T>Does yours say the same?</T></span>
            <button type="button" className="btn" onClick={() => settle('right')}><T>Yes, it does</T></button>
            <button type="button" className="btn" onClick={() => settle('wrong')}><T>No</T></button>
          </div>}
        </form>
      )}
      {result && <button className="btn main big" onClick={() => onDone(result)}><T>Next</T></button>}
    </>
  );
}
