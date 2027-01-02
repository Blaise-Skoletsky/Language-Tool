import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { LookalikePair, Option, Quiz, Word } from '../../core/types.ts';
import { get, post } from '../api.ts';
import { plural, useApp, useKeys, useLoad, tag, glyphs } from '../context.ts';
import { Meaning, T } from '../label.tsx';
import { Icon } from '../icons.tsx';
import { Burst, FocusScreen, hueOf, KnowWord, Picture, Ring, sayWord, VoiceNote, Waiting, warm } from '../parts.tsx';
import { SayIt, useSaid } from '../say-it.tsx';
import { Shadow } from '../shadow.tsx';
import { chime, clip, stopSound, type VoiceKind } from '../speech.ts';
import { Round } from './lookalikes.tsx';
import { Back } from './study.tsx';

type Exercise =
  | { kind: 'meet'; word: Word }
  | { kind: 'hear' | 'read' | 'find'; word: Word; choices: Option[] } // Pick the meaning by ear, by eye, or pick the word for a meaning.
  | { kind: 'say'; word: Word };
/** `shadow` is the example sentence, said right after the speaker. */
type Step = Exercise | { kind: 'shadow'; word: Word };

const mix = <T,>(a: T[]): T[] => a.map((v) => [Math.random(), v] as const).sort((x, y) => x[0] - y[0]).map((x) => x[1]);

interface Data {
  words: Word[];
  quizzes: Record<number, Quiz>;
}

const quiz = (kind: keyof Quiz, word: Word, data: Data): Exercise => ({ kind, word, choices: data.quizzes[word.id][kind] });

const SHADOWED = 2;
/** The shortest example sentences, to say after the speaker once all of their words have been practised. */
const shortest = (words: Word[]): Word[] => words.filter((w) => w.example && w.example.length <= 60).sort((a, b) => a.example.length - b.example.length).slice(0, SHADOWED);

/** Meet four words, use them, meet four more, mix them all, then say whole sentences. */
function plan(data: Data, quiet: boolean): Step[] {
  const { words } = data;
  const steps: Step[] = [];
  for (let i = 0; i < words.length; i += 4) {
    const own = words.slice(i, i + 4);
    steps.push(...own.map((word): Step => ({ kind: 'meet', word })));
    steps.push(...mix(own).map((w) => quiz('hear', w, data)));
    steps.push(...mix(own).map((word): Step => ({ kind: 'say', word })));
  }
  steps.push(...mix(words).map((w, i) => quiz(i % 2 ? 'find' : 'read', w, data)));
  if (!quiet) steps.push(...shortest(words).map((word): Step => ({ kind: 'shadow', word })));
  return steps;
}

export function Lesson({ number }: { number: number }) {
  const { lang, state, focus, refresh, run, reward } = useApp();
  const { data, error, again } = useLoad(() => post<Data>(`/languages/${lang.id}/lesson`, { number }), [number]);
  const [steps, setSteps] = useState<Step[]>([]);
  const [at, setAt] = useState(0);
  const [turn, setTurn] = useState(0);
  const [slips, setSlips] = useState(0);
  const [won, setWon] = useState<number | null>(null);
  const [pairs, setPairs] = useState<LookalikePair[]>([]);
  useEffect(() => {
    if (!data) return;
    setSteps(plan(data, state.settings.quiet === '1'));
    setAt(0);
    warm(data.words, lang);
    shortest(data.words).forEach((w) => clip(w.example, lang).catch(() => {}));
  }, [data]);
  const close = () => (stopSound(), focus(null), refresh());

  async function next(right: boolean) {
    const step = steps[at];
    // A missed step comes back at the end of the lesson.
    const all = right || step.kind === 'meet' ? steps : [...steps, step];
    if (!right) setSlips((n) => n + 1);
    setSteps(all);
    if (at + 1 < all.length) return setAt(at + 1);
    await finish();
  }
  /** Leaves out everything else the lesson had for a word. */
  async function known(word: Word) {
    const left = steps.slice(at).filter((s) => s.word.id !== word.id);
    setTurn((n) => n + 1);
    setSteps([...steps.slice(0, at), ...left]);
    if (!left.length) await finish();
  }
  async function finish() {
    const out = await run(() => post<{ coins: number }>(`/languages/${lang.id}/lesson/done`, { words: data!.words.map((w) => w.id) }));
    if (!out) return;
    // A short round on words the learner mixes up closes the lesson. The lesson counts without it.
    const mixed = await get<LookalikePair[]>(`/languages/${lang.id}/lookalikes?limit=2`).catch(() => []);
    setPairs(mixed);
    setWon(out.coins);
    if (!mixed.length) reward(out.coins, true);
  }
  const sorted = (coins: number) => {
    setPairs([]);
    reward(won! + coins, true);
  };
  const now = steps[at];
  return (
    <FocusScreen onClose={close} progress={won !== null ? 1 : steps.length ? at / steps.length : 0}>
      {error && <Failed error={error} again={again} />}
      {!data && !error && <Waiting>Preparing the lesson</Waiting>}
      {won === null && now && <Fragment key={`${at}-${turn}`}>{now.kind === 'shadow'
        ? <Shadow text={now.word.example} reading={now.word.exampleReading} meaning={now.word.exampleMeaning} onDone={() => next(true)} />
        : <><StepView step={now} onDone={next} /><KnowWord word={now.word} onKnown={() => known(now.word)} /></>}</Fragment>}
      {won !== null && pairs.length > 0 && <Round pairs={pairs} onDone={sorted} />}
      {won !== null && !pairs.length && data && (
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

function StepView({ step, onDone, test }: { step: Exercise; onDone: (right: boolean) => void; test?: boolean }) {
  const { lang, state } = useApp();
  const [voice, setVoice] = useState<VoiceKind | null>(null);
  const [picked, setPicked] = useState<Option | null>(null);
  const [said, setSaid] = useSaid(0);
  const mic = useRef<(() => void) | null>(null);
  const { word } = step;
  const play = (rate = 1) => sayWord(word, lang, rate).then(setVoice);
  const isRight = (o: Option) => o.term === word.term;
  const right = !!picked && isRight(picked);
  const quiet = state.settings.quiet === '1';
  useEffect(() => {
    if (step.kind === 'hear' || (step.kind === 'meet' && !quiet)) play();
  }, []);

  function pick(o: Option) {
    if (picked) return;
    setPicked(o);
    chime(isRight(o) ? 'right' : 'wrong');
    if (!isRight(o) && o.term) post(`/words/${word.id}/mixup`, { term: o.term }).catch(() => {});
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
        <button className="btn main big" onClick={() => onDone(true)}><T>Next</T></button>
      </>
    );
  }
  if (step.kind === 'say') {
    return (
      <>
        <h2><T>How do you say this?</T></h2>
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
      <h2><T>{step.kind === 'hear' ? 'What did you hear?' : step.kind === 'read' ? 'What does this mean?' : 'Which one is this?'}</T></h2>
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
          <button key={i} className={`btn ${picked ? (isRight(c) ? 'yes' : c === picked ? 'no' : '') : ''}`} disabled={!!picked} onClick={() => pick(c)}>
            <kbd>{i + 1}</kbd>{step.kind === 'find' ? <span lang={tag(lang)} style={{ fontSize: 22 }}>{glyphs(lang, c.term)}</span> : c.meaning}
          </button>
        ))}
      </div>
      {picked && <button className="btn main big" onClick={() => onDone(right)}><T>Next</T></button>}
    </>
  );
}

export function Checkpoint({ number }: { number: number }) {
  const { lang, state, focus, refresh, run, reward } = useApp();
  const { data, error, again } = useLoad(() => post<Data>(`/languages/${lang.id}/checkpoint`, { number }), [number]);
  const steps = useMemo(() => {
    const kinds = state.settings.quiet === '1' ? (['read', 'find'] as const) : (['say', 'hear', 'read', 'find'] as const);
    return (data?.words ?? []).map((w, i): Exercise => {
      const kind = kinds[i % kinds.length];
      return kind === 'say' ? { kind, word: w } : quiz(kind, w, data!);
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
