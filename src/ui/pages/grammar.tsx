import { useEffect, useMemo, useState } from 'react';
import type { GrammarExercise, GrammarLesson } from '../../core/grammar.ts';
import { post } from '../api.ts';
import { glyphs, tag, useApp, useKeys, useLoad } from '../context.ts';
import { Cue, T } from '../label.tsx';
import { Burst, FocusScreen, SoundButton, Text, Waiting } from '../parts.tsx';
import { chime, clip, say, speechReady, stopSound } from '../speech.ts';

export function Grammar({ unit }: { unit: number }) {
  const { lang, focus, refresh, run, reward, finishStep } = useApp();
  const { data, error, again } = useLoad(() => post<GrammarLesson>(`/languages/${lang.id}/grammar`, { unit }), [unit]);
  const [at, setAt] = useState(-1); // -1 is the explanation.
  const [queue, setQueue] = useState<GrammarExercise[]>([]);
  const [slips, setSlips] = useState(0);
  const [won, setWon] = useState<number | null>(null);
  useEffect(() => {
    if (!data) return;
    setQueue(data.exercises);
    if (speechReady(lang.code)) data.examples.forEach((e) => clip(e.text, lang).catch(() => {}));
  }, [data]);
  const close = () => (stopSound(), focus(null), refresh());
  async function next(right: boolean) {
    const all = right ? queue : [...queue, queue[at]]; // A missed one comes back at the end.
    if (!right) setSlips((n) => n + 1);
    setQueue(all);
    if (at + 1 < all.length) return setAt(at + 1);
    const out = await run(() => post<{ coins: number }>(`/languages/${lang.id}/grammar/done`, { unit }));
    if (!out) return;
    finishStep('grammar');
    setWon(out.coins);
    reward(out.coins, true);
  }
  return (
    <FocusScreen onClose={close} progress={won !== null ? 1 : queue.length ? Math.max(0, at) / queue.length : 0}>
      {error && <div className="win"><p className="error">{error}</p><button className="btn main" onClick={again}><T>Try again</T></button></div>}
      {!data && !error && <Waiting>Writing this lesson. It is saved, so it opens at once next time</Waiting>}
      {data && won === null && at < 0 && (
        <article className="lesson">
          <h1>{data.title}</h1>
          <p className="compare">{data.compare}</p>
          <ul className="points">{data.points.map((p, i) => <li key={i}>{p}</li>)}</ul>
          <div className="wide">
            {data.examples.map((e, i) => (
              <div key={i} className="example row">
                <div className="grow">
                  <Text text={e.text} marks />
                  {e.reading && <div className="small" style={{ color: 'var(--reading)' }}>{e.reading}</div>}
                  <div style={{ fontSize: 17 }}>{e.translation}</div>
                  {e.own && <div className="small soft">Word for word: {e.own}</div>}
                </div>
                <SoundButton onPlay={(rate) => say(e.text, lang, { rate })} />
              </div>
            ))}
          </div>
          <button className="btn main big" onClick={() => setAt(0)}><T>Practise it</T></button>
        </article>
      )}
      {won === null && at >= 0 && queue[at] && <Exercise key={at} item={queue[at]} onDone={next} />}
      {won !== null && data && (
        <div className="win">
          <h1>{data.title}</h1>
          <p className="soft">{slips ? `Done, with ${slips} to look at again along the way.` : 'Done, without a mistake.'} You can open it again from the path.</p>
          <button className="btn main big" onClick={close}><T>Done</T></button>
        </div>
      )}
    </FocusScreen>
  );
}

function Exercise({ item, onDone }: { item: GrammarExercise; onDone: (right: boolean) => void }) {
  const { lang } = useApp();
  const [picked, setPicked] = useState<number[]>([]);
  const [result, setResult] = useState<boolean | null>(null);
  const pieces = useMemo(() => (item.kind === 'order' ? item.choices.map((c) => [Math.random(), c] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]) : item.choices), [item]);
  const whole = item.kind === 'gap' ? item.prompt.replace('___', item.answer) : item.answer;
  const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
  function settle(ok: boolean) {
    setResult(ok);
    chime(ok ? 'right' : 'wrong');
  }
  function pick(i: number) {
    if (result !== null || !pieces[i] || picked.includes(i)) return;
    const all = [...picked, i];
    setPicked(all);
    if (item.kind === 'gap') settle(pieces[i] === item.answer);
    else if (all.length === pieces.length) settle(bare(all.map((n) => pieces[n]).join('')) === bare(item.answer));
  }
  useKeys((e) => {
    if (result !== null && (e.key === 'Enter' || e.key === ' ')) (e.preventDefault(), onDone(result));
    else pick(Number(e.key) - 1);
  });
  return (
    <>
      <h2><Cue>{item.kind === 'gap' ? 'Fill the gap' : 'Put the words in order'}</Cue></h2>
      <div className={`card ${result === null ? '' : result ? 'right' : 'shake'}`}>
        <div className="face" style={{ minHeight: 150 }}>
          {(item.kind === 'gap' || result !== null) && <div style={{ fontSize: 28 }} lang={tag(lang)}>{result === null ? glyphs(lang, item.prompt) : <Text text={whole} />}</div>}
          <div className="soft" style={{ fontSize: 18 }}>{item.translation}</div>
          {result !== null && <><p>{item.why}</p><SoundButton onPlay={(rate) => say(whole, lang, { rate })} /></>}
        </div>
      </div>
      {result && <Burst count={18} y="38%" />}
      {item.kind === 'gap' ? (
        <div className="choices">
          {pieces.map((c, i) => <button key={i} disabled={result !== null} className={`btn ${result === null ? '' : c === item.answer ? 'yes' : picked.includes(i) ? 'no' : ''}`} onClick={() => pick(i)}><kbd>{i + 1}</kbd><span lang={tag(lang)} style={{ fontSize: 21 }}>{glyphs(lang, c)}</span></button>)}
        </div>
      ) : (
        <>
          <div className="pieces answer">{picked.map((i) => <button key={i} className="btn" lang={tag(lang)} disabled={result !== null} onClick={() => setPicked(picked.filter((x) => x !== i))}>{glyphs(lang, pieces[i])}</button>)}</div>
          <div className="pieces">{pieces.map((c, i) => !picked.includes(i) && <button key={i} className="btn" lang={tag(lang)} onClick={() => pick(i)}>{glyphs(lang, c)}</button>)}</div>
        </>
      )}
      {result !== null && <button className="btn main big" onClick={() => onDone(result)}><Cue>Next</Cue></button>}
    </>
  );
}
