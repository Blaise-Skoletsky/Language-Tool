import { useEffect, useRef, useState } from 'react';
import type { LookalikeAsk, LookalikePair, Word } from '../../core/types.ts';
import { differs } from '../../shared/apart.ts';
import { get, post } from '../api.ts';
import { glyphs, tag, useApp, useKeys, useLoad } from '../context.ts';
import { Icon } from '../icons.tsx';
import { Meaning, T } from '../label.tsx';
import { Burst, FocusScreen, Picture, sayWord, SoundButton, VoiceNote, Waiting } from '../parts.tsx';
import { chime, clip, stopSound, type VoiceKind } from '../speech.ts';

type Step = { pair: number } & ({ kind: 'compare' } | LookalikeAsk);

/** Each pair side by side first. Then their questions take turns, so that no answer follows from the one before. */
function plan(pairs: LookalikePair[]): Step[] {
  const most = Math.max(0, ...pairs.map((p) => p.asks.length));
  return [
    ...pairs.map((_, pair): Step => ({ kind: 'compare', pair })),
    ...Array.from({ length: most }, (_, i) => pairs.flatMap((p, pair): Step[] => (p.asks[i] ? [{ ...p.asks[i], pair }] : []))).flat(),
  ];
}

/** Letters that the other word does not have stand out. */
function Marked({ text, marks }: { text: string; marks: boolean[] }) {
  return <>{[...text.normalize('NFC')].map((c, i) => (marks[i] ? <span key={i} className="differs">{c}</span> : c))}</>;
}

/** A short round on words that the learner takes for each other. */
export function Round({ pairs, onDone }: { pairs: LookalikePair[]; onDone: (coins: number) => void }) {
  const { lang, run, state } = useApp();
  const [steps, setSteps] = useState(() => plan(pairs));
  const [at, setAt] = useState(0);
  const [missed, setMissed] = useState<number[]>([]);
  /** Pairs whose two sounds were both confirmed. A doubtful sound would teach the very mix-up this is about. */
  const [clear, setClear] = useState<number[]>([]);
  const busy = useRef(false);
  const quiet = state.settings.quiet === '1';
  useEffect(() => {
    let live = true;
    const sure = async (w: Word) => {
      if (w.audio) return true;
      const { kind } = await clip(w.term, lang, { word: true, reading: w.reading, soon: true });
      return kind === 'computer' || kind === 'person';
    };
    if (!quiet) pairs.forEach(async (p, i) => {
      const both = (await sure(p.a).catch(() => false)) && (await sure(p.b).catch(() => false));
      if (live && both) setClear((c) => [...c, i]);
    });
    return () => {
      live = false;
      stopSound();
    };
  }, []);

  async function next(right: boolean) {
    if (busy.current) return;
    const step = steps[at];
    const wrong = right || missed.includes(step.pair) ? missed : [...missed, step.pair];
    const all = right ? steps : [...steps, step];
    setMissed(wrong);
    setSteps(all);
    if (at + 1 < all.length) return setAt(at + 1);
    busy.current = true;
    const out = await run(() => post<{ coins: number }>(`/languages/${lang.id}/lookalikes`, { results: pairs.map((p, i) => ({ a: p.a.id, b: p.b.id, clean: !wrong.includes(i) })) }));
    onDone(out?.coins ?? 0);
  }
  const step = steps[at];
  const pair = pairs[step.pair];
  return (
    <>
      <div className="row soft"><T>Words you mix up</T><span>{at + 1}/{steps.length}</span></div>
      {step.kind === 'compare' ? <Compare key={at} pair={pair} onDone={() => next(true)} />
        : <Question key={at} pair={pair} ask={step.kind === 'hear' && !clear.includes(step.pair) ? { ...step, kind: 'find' } : step} onDone={next} />}
      <button className="btn bare" onClick={() => onDone(0)}><T>Skip</T></button>
    </>
  );
}

function Compare({ pair: { a, b }, onDone }: { pair: LookalikePair; onDone: () => void }) {
  const { lang } = useApp();
  const [voice, setVoice] = useState<VoiceKind | null>(null);
  const terms = [glyphs(lang, a.term), glyphs(lang, b.term)];
  const [marks, sounds] = [differs(terms[0], terms[1]), differs(a.reading, b.reading)];
  // Words that share nothing would be marked from end to end, which shows no difference.
  const shared = (m: [boolean[], boolean[]]) => m.some((side) => side.some((x) => !x));
  useKeys((e) => {
    if (e.key === 'Enter' || e.key === ' ') (e.preventDefault(), onDone());
  });
  return (
    <>
      <h2><T>Can you tell them apart?</T></h2>
      <div className="pair">
        {[a, b].map((w, i) => (
          <div key={w.id} className="face">
            <Picture word={w} />
            <div className="bigterm" lang={tag(lang)}>{shared(marks) ? <Marked text={terms[i]} marks={marks[i]} /> : terms[i]}</div>
            {w.reading && <div className="reading">{shared(sounds) ? <Marked text={w.reading} marks={sounds[i]} /> : w.reading}</div>}
            <SoundButton onPlay={(rate) => sayWord(w, lang, rate).then(setVoice)} />
            <div className="mean"><Meaning word={w} /></div>
            {w.example && <div className="soft"><span lang={tag(lang)}>{glyphs(lang, w.example)}</span><div className="small">{w.exampleMeaning}</div></div>}
          </div>
        ))}
      </div>
      <VoiceNote kind={voice} />
      <button className="btn main big" onClick={onDone}><T>Next</T></button>
    </>
  );
}

function Question({ pair, ask, onDone }: { pair: LookalikePair; ask: LookalikeAsk; onDone: (right: boolean) => void }) {
  const { lang, state } = useApp();
  // The question stays as it was asked, even if the sounds turn out to be fine a moment later.
  const [kind] = useState(ask.kind);
  const [choices] = useState(() => (Math.random() < 0.5 ? [pair.a, pair.b] : [pair.b, pair.a]));
  const [picked, setPicked] = useState<Word | null>(null);
  const word = ask.word === pair.a.id ? pair.a : pair.b;
  const right = picked?.id === word.id;
  const play = () => sayWord(word, lang);
  useEffect(() => void (kind === 'hear' && play()), []);
  function pick(w: Word) {
    if (picked) return;
    setPicked(w);
    chime(w.id === word.id ? 'right' : 'wrong');
    if (kind !== 'hear' && state.settings.quiet !== '1') setTimeout(play, 300);
  }
  useKeys((e) => {
    if (e.key === 'r' && (kind === 'hear' || picked)) play();
    if (picked && (e.key === 'Enter' || e.key === ' ')) (e.preventDefault(), onDone(right));
    else if (!picked && choices[Number(e.key) - 1]) pick(choices[Number(e.key) - 1]);
  });
  return (
    <>
      <h2><T>{kind === 'hear' ? 'Which word did you hear?' : kind === 'read' ? 'What does this mean?' : 'Which one is this?'}</T></h2>
      <div className={`card ${picked ? (right ? 'right' : 'shake') : ''}`}>
        <div className="face" style={{ minHeight: 190 }}>
          {kind === 'hear' && <button className="sound-big" aria-label="Play again" onClick={play}><Icon name="sound" /></button>}
          {kind === 'find' && <div className="mean">{word.meaning}</div>}
          {kind === 'read' && <div className="bigterm" style={{ fontSize: 46 }} lang={tag(lang)}>{glyphs(lang, word.term)}</div>}
        </div>
      </div>
      {right && <Burst count={18} y="38%" />}
      <div className="choices">
        {choices.map((c, i) => (
          <button key={c.id} className={`btn ${picked ? (c.id === word.id ? 'yes' : c === picked ? 'no' : '') : ''}`} disabled={!!picked} onClick={() => pick(c)}>
            <kbd>{i + 1}</kbd>
            {/* Once it is answered, both show everything, so that a slip explains itself. */}
            {(kind !== 'read' || picked) && <span lang={tag(lang)} style={{ fontSize: 24 }}>{glyphs(lang, c.term)}</span>}
            {picked && c.reading && <span style={{ color: 'var(--reading)' }}>{c.reading}</span>}
            {(kind === 'read' || picked) && <span>{c.meaning}</span>}
          </button>
        ))}
      </div>
      {picked && <button className="btn main big" onClick={() => onDone(right)}><T>Next</T></button>}
    </>
  );
}

/** A round by itself, from the roadmap or after the cards. */
export function Lookalikes() {
  const { lang, focus, refresh, reward } = useApp();
  const { data, error, again } = useLoad(() => get<LookalikePair[]>(`/languages/${lang.id}/lookalikes`), [lang.id]);
  const close = () => (stopSound(), focus(null), refresh());
  const done = (coins: number) => {
    if (coins) reward(coins, true);
    close();
  };
  return (
    <FocusScreen onClose={close}>
      {error && <div className="win"><p className="error">{error}</p><button className="btn main" onClick={again}><T>Try again</T></button></div>}
      {!data && !error && <Waiting>Getting your words</Waiting>}
      {data && (data.length ? <Round pairs={data} onDone={done} /> : <div className="win"><h1><T>Well done</T></h1><button className="btn main big" onClick={close}><T>Done</T></button></div>)}
    </FocusScreen>
  );
}
