import { useEffect, useMemo, useRef, useState } from 'react';
import type { Word } from '../../core/types.ts';
import { post } from '../api.ts';
import { plural, useApp, useKeys, useLoad, tag, glyphs } from '../context.ts';
import { Cue, Meaning, T } from '../label.tsx';
import { Icon } from '../icons.tsx';
import { Burst, FocusScreen, hueOf, Picture, Ring, sayWord, VoiceNote, Waiting, warm } from '../parts.tsx';
import { SayIt, useSaid } from '../say-it.tsx';
import { chime, stopSound, type VoiceKind } from '../speech.ts';
import { Back } from './study.tsx';

type Step =
  | { kind: 'meet'; word: Word }
  | { kind: 'hear' | 'read' | 'find'; word: Word; choices: Word[] } // Pick the meaning by ear, by eye, or pick the word for a meaning.
  | { kind: 'say'; word: Word };

const mix = <T,>(a: T[]): T[] => a.map((v) => [Math.random(), v] as const).sort((x, y) => x[0] - y[0]).map((x) => x[1]);

/** Words that sound the same, such as 他 and 她, are never both offered by ear. */
function quiz(kind: 'hear' | 'read' | 'find', word: Word, all: Word[]): Step {
  const others = mix(all.filter((w) => w.id !== word.id && w.meaning !== word.meaning && w.term !== word.term && !(kind === 'hear' && word.reading && w.reading === word.reading))).slice(0, 3);
  return { kind, word, choices: mix([word, ...others]) };
}

/** Meet four words, use them, meet four more, then mix them all. */
function plan(words: Word[]): Step[] {
  const steps: Step[] = [];
  for (let i = 0; i < words.length; i += 4) {
    const own = words.slice(i, i + 4);
    steps.push(...own.map((word): Step => ({ kind: 'meet', word })));
    steps.push(...mix(own).map((w) => quiz('hear', w, words)));
    steps.push(...mix(own).map((word): Step => ({ kind: 'say', word })));
  }
  steps.push(...mix(words).map((w, i) => quiz(i % 2 ? 'find' : 'read', w, words)));
  return steps;
}

export function Lesson({ number }: { number: number }) {
  const { lang, focus, refresh, run, reward } = useApp();
  const { data, error, again } = useLoad(() => post<{ words: Word[] }>(`/languages/${lang.id}/lesson`, { number }), [number]);
  const [steps, setSteps] = useState<Step[]>([]);
  const [at, setAt] = useState(0);
  const [slips, setSlips] = useState(0);
  const [won, setWon] = useState<number | null>(null);
  useEffect(() => {
    if (!data) return;
    setSteps(plan(data.words));
    setAt(0);
    warm(data.words, lang);
  }, [data]);
  const close = () => (stopSound(), focus(null), refresh());

  async function next(right: boolean) {
    const step = steps[at];
    // A missed step comes back at the end of the lesson.
    const all = right || step.kind === 'meet' ? steps : [...steps, step];
    if (!right) setSlips((n) => n + 1);
    setSteps(all);
    if (at + 1 < all.length) return setAt(at + 1);
    const out = await run(() => post<{ coins: number }>(`/languages/${lang.id}/lesson/done`, { words: data!.words.map((w) => w.id) }));
    if (!out) return;
    setWon(out.coins);
    reward(out.coins, true);
  }
  return (
    <FocusScreen onClose={close} progress={won !== null ? 1 : steps.length ? at / steps.length : 0}>
      {error && <Failed error={error} again={again} />}
      {!data && !error && <Waiting>Preparing the lesson</Waiting>}
      {won === null && steps[at] && <StepView key={at} step={steps[at]} onDone={next} />}
      {won !== null && data && (
        <div className="win">
          <Ring size={150} width={12} parts={(['written', 'reading', 'meaning', 'sound', 'picture'] as const).map((s) => ({ hue: hueOf(s), fill: 1 }))} />
          <h1><T n={number}>{'Lesson {n} done'}</T></h1>
          <p className="soft">{plural(data.words.length, 'word')} {won ? 'will come back in your cards, starting today' : 'practised again'}. {slips ? `You fixed ${plural(slips, 'slip')} on the way.` : 'No slips.'}</p>
          <div className="row wrap" style={{ justifyContent: 'center', fontSize: 24 }}>{data.words.map((w) => <span key={w.id} lang={tag(lang)} className="chip" style={{ cursor: 'default' }}>{glyphs(lang, w.term)}</span>)}</div>
          <div className="row"><button className="btn main big" onClick={close}><T>Done</T></button><button className="btn big" onClick={() => focus({ kind: 'cards' })}><T>Go to cards</T></button></div>
        </div>
      )}
    </FocusScreen>
  );
}

const Failed = ({ error, again }: { error: string; again: () => void }) => (
  <div className="win"><p className="error">{error}</p><button className="btn main" onClick={again}><T>Try again</T></button></div>
);

function StepView({ step, onDone, test }: { step: Step; onDone: (right: boolean) => void; test?: boolean }) {
  const { lang, state } = useApp();
  const [voice, setVoice] = useState<VoiceKind | null>(null);
  const [picked, setPicked] = useState<Word | null>(null);
  const [said, setSaid] = useSaid(0);
  const mic = useRef<(() => void) | null>(null);
  const { word } = step;
  const play = (rate = 1) => sayWord(word, lang, rate).then(setVoice);
  const right = picked?.id === word.id;
  const quiet = state.settings.quiet === '1';
  useEffect(() => {
    if (step.kind === 'hear' || (step.kind === 'meet' && !quiet)) play();
  }, []);

  function pick(w: Word) {
    if (picked) return;
    setPicked(w);
    chime(w.id === word.id ? 'right' : 'wrong');
    if (step.kind !== 'hear' && !quiet) setTimeout(() => play(), 300);
  }
  const spoken = said.word;
  useKeys((e) => {
    if (e.key === 'r') play();
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (step.kind === 'meet') onDone(true);
      else if (step.kind === 'say') spoken?.passed ? onDone(true) : e.key === ' ' && mic.current?.();
      else if (picked) onDone(right);
    }
    if ('choices' in step && !picked && step.choices[Number(e.key) - 1]) pick(step.choices[Number(e.key) - 1]);
  });

  if (step.kind === 'meet') {
    return (
      <>
        <div className="card"><div className="face"><Back word={word} onPlay={play} voice={voice} /></div></div>
        <button className="btn main big" onClick={() => onDone(true)}><Cue>Next</Cue></button>
      </>
    );
  }
  if (step.kind === 'say') {
    return (
      <>
        <h2><Cue>How do you say this?</Cue></h2>
        <div className={`card ${spoken?.passed ? 'right' : ''}`}>
          <div className="face">
            <Picture word={word} />
            <div className="mean">{word.meaning}</div>
            {spoken && <div className="bigterm" style={{ fontSize: 40 }} lang={tag(lang)}>{glyphs(lang, word.term)}</div>}
            {spoken && word.reading && <div className="reading">{word.reading}</div>}
          </div>
        </div>
        {spoken?.passed && <Burst count={18} y="38%" />}
        <SayIt word={word} parts={['word']} said={said} onSaid={setSaid} control={mic} />
        <div className="row">
          {!test && !spoken?.passed && <button className="btn" onClick={() => play()}><Icon name="sound" /> <T>Hear it</T></button>}
          {spoken?.passed ? <button className="btn main big" onClick={() => onDone(true)}><T>Next</T></button>
            : <button className="btn" onClick={() => onDone(!test)}><T>{test ? 'I don’t know' : 'I can’t speak now'}</T></button>}
        </div>
      </>
    );
  }
  return (
    <>
      <h2><Cue>{step.kind === 'hear' ? 'What did you hear?' : step.kind === 'read' ? 'What does this mean?' : 'Which one is this?'}</Cue></h2>
      <div className={`card ${picked ? (right ? 'right' : 'shake') : ''}`}>
        <div className="face" style={{ minHeight: 190 }}>
          {step.kind === 'hear' && <button className="sound-big" aria-label="Play again" onClick={() => play()}><Icon name="sound" /></button>}
          {step.kind === 'find' && <><Picture word={word} /><div className="mean">{word.meaning}</div></>}
          {(step.kind === 'read' || (step.kind === 'hear' && picked)) && <div className="bigterm" style={{ fontSize: 46 }} lang={tag(lang)}>{glyphs(lang, word.term)}</div>}
          {picked && word.reading && <div className="reading">{word.reading}</div>}
          <VoiceNote kind={voice} />
        </div>
      </div>
      {right && <Burst count={18} y="38%" />}
      <div className="choices">
        {step.choices.map((c, i) => (
          <button key={c.id} className={`btn ${picked ? (c.id === word.id ? 'yes' : c.id === picked.id ? 'no' : '') : ''}`} disabled={!!picked} onClick={() => pick(c)}>
            <kbd>{i + 1}</kbd>{step.kind === 'find' ? <span lang={tag(lang)} style={{ fontSize: 22 }}>{glyphs(lang, c.term)}</span> : c.meaning}
          </button>
        ))}
      </div>
      {picked && <button className="btn main big" onClick={() => onDone(right)}><Cue>Next</Cue></button>}
    </>
  );
}

export function Checkpoint({ number }: { number: number }) {
  const { lang, state, focus, refresh, run, reward } = useApp();
  const { data, error, again } = useLoad(() => post<{ words: Word[] }>(`/languages/${lang.id}/checkpoint`, { number }), [number]);
  const steps = useMemo(() => {
    const kinds = state.settings.quiet === '1' ? (['read', 'find'] as const) : (['say', 'hear', 'read', 'find'] as const);
    return (data?.words ?? []).map((w, i): Step => {
      const kind = kinds[i % kinds.length];
      return kind === 'say' ? { kind, word: w } : quiz(kind, w, data!.words);
    });
  }, [data]);
  const [results, setResults] = useState<{ id: number; correct: boolean }[]>([]);
  const [end, setEnd] = useState<{ passed: boolean; right: number; of: number; coins: number } | null>(null);
  useEffect(() => void (data && warm(data.words, lang)), [data]);
  const close = () => (stopSound(), focus(null), refresh());
  const step = steps[results.length];
  async function done(correct: boolean) {
    const all = [...results, { id: step.word.id, correct }];
    setResults(all);
    if (all.length < steps.length) return;
    const out = await run(() => post<NonNullable<typeof end>>(`/languages/${lang.id}/checkpoint/done`, { number, results: all }));
    if (!out) return;
    setEnd(out);
    if (out.passed) reward(out.coins, true);
  }
  const missed = data?.words.filter((w) => results.some((r) => r.id === w.id && !r.correct)) ?? [];
  return (
    <FocusScreen onClose={close} progress={steps.length ? results.length / steps.length : 0}>
      {error && <Failed error={error} again={again} />}
      {!data && !error && <Waiting>Preparing the checkpoint</Waiting>}
      {!end && step && <StepView key={results.length} step={step} onDone={done} test />}
      {end && (
        <div className="win">
          <div className="emoji">{end.passed ? '🏁' : '🧭'}</div>
          <h1>{end.passed ? `Checkpoint ${number} passed` : 'Not passed yet'}</h1>
          <p className="soft">{end.right} / {end.of}. <T>{end.passed ? 'The next unit is open.' : 'You need 80%. The words you missed come back in your cards.'}</T></p>
          {missed.length > 0 && <div className="row wrap" style={{ justifyContent: 'center' }}>{missed.map((w) => <span key={w.id} className="chip" style={{ cursor: 'default' }}><span lang={tag(lang)}>{glyphs(lang, w.term)}</span> <span className="soft">{w.meaning}</span></span>)}</div>}
          <button className="btn main big" onClick={close}><T>Done</T></button>
        </div>
      )}
    </FocusScreen>
  );
}
