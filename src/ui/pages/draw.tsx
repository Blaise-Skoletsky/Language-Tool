import HanziWriter from 'hanzi-writer';
import { useEffect, useRef, useState } from 'react';
import type { DrawItem } from '../../core/draw.ts';
import { backwards, fits, type Point } from '../../shared/strokes.ts';
import { get, post, raw } from '../api.ts';
import { glyphs, tag, useApp, useLoad } from '../context.ts';
import { Cue, T } from '../label.tsx';
import { Icon } from '../icons.tsx';
import { Burst, Practice, SoundButton, Waiting } from '../parts.tsx';
import { chime, say, stopSound } from '../speech.ts';

const SIZE = 320;
/** After this many tries the stroke is drawn for the learner. */
const TRIES = 3;

export function Draw({ text }: { text: string }) {
  const { lang, go, refresh, reward, finishStep } = useApp();
  const { data, error } = useLoad(() => get<DrawItem[]>(`/languages/${lang.id}/draw?text=${encodeURIComponent(text)}`), [lang.id, text]);
  const [at, setAt] = useState(0);
  const [scores, setScores] = useState<number[]>([]);
  const [coins, setCoins] = useState(0);
  const close = () => (stopSound(), go('today'), refresh());
  async function done(score: number) {
    const all = [...scores, score];
    setScores(all);
    const out = await post<{ coins: number }>(`/languages/${lang.id}/draw`, { char: data![at].char, score }).catch(() => ({ coins: 0 }));
    setCoins(coins + out.coins);
    if (all.length === data!.length) {
      if (!text) finishStep('draw');
      reward(coins + out.coins, true);
    }
    setAt(at + 1);
  }
  const item = data?.[at];
  return (
    <Practice progress={data?.length ? at / data.length : 0}>
      {error && <p className="error">{error}</p>}
      {!data && !error && <Waiting>Choosing characters</Waiting>}
      {data && !data.length && <div className="win"><h1>No strokes for that yet</h1><button className="btn main big" onClick={close}><T>Done</T></button></div>}
      {item && <One key={`${at}-${item.char}`} item={item} onDone={done} />}
      {data && data.length > 0 && !item && (
        <div className="win">
          <h1><Cue>Well done</Cue></h1>
          <div className="row wrap" style={{ justifyContent: 'center', gap: 22 }}>
            {data.map((d, i) => <div key={i}><div className="bigterm" style={{ fontSize: 54 }} lang={tag(lang)}>{d.char}</div><span style={{ color: scores[i] >= 80 ? 'var(--right)' : 'var(--reading)' }}>{scores[i]}%</span></div>)}
          </div>
          <p className="soft">Characters under 80% come back next time. The others wait longer each time you draw them well.</p>
          <button className="btn main big" onClick={close}><T>Done</T></button>
        </div>
      )}
    </Practice>
  );
}

/** Watch a new character, trace it, then draw it from memory. Only the last one is scored. */
function One({ item, onDone }: { item: DrawItem; onDone: (score: number) => void }) {
  const { lang } = useApp();
  const pad = useRef<HTMLDivElement>(null);
  const writer = useRef<HanziWriter | null>(null);
  const missed = useRef(new Map<number, number>());
  const [stage, setStage] = useState<'watch' | 'trace' | 'memory'>(item.fresh ? 'watch' : 'memory');
  const [score, setScore] = useState<{ value: number; strokes: number; slips: number[]; helped: boolean } | null>(null);
  const [note, setNote] = useState('');
  const [helped, setHelped] = useState(false);

  useEffect(() => {
    const box = pad.current!;
    box.replaceChildren();
    missed.current.clear();
    setNote('');
    let live = true;
    let lines: Point[][] = [];
    const w = HanziWriter.create(box, item.char, {
      width: SIZE, height: SIZE, padding: 18, showCharacter: false, showOutline: stage !== 'memory', strokeColor: '#23313a', outlineColor: '#d5d3ca', drawingColor: '#23313a', highlightColor: '#e2574c', radicalColor: null,
      drawingWidth: 22, strokeAnimationSpeed: 1.3, delayBetweenStrokes: 180, showHintAfterMisses: stage === 'memory' ? 2 : 1,
      // The library's own check is switched off, because fits() below decides.
      leniency: 0,
      charDataLoader: (char, done) => void raw('GET', `/strokes?char=${encodeURIComponent(char)}`).then((r) => r.json()).then((d) => {
        lines = d.medians.map((s: number[][]) => s.map(([x, y]) => ({ x, y })));
        done(d);
      }),
    });
    writer.current = w;
    if (stage === 'watch') w.animateCharacter({ onComplete: () => live && setNote('done') });
    else {
      w.quiz({
        onMistake: ({ strokeNum, mistakesOnStroke, drawnPath }) => {
          if (fits(drawnPath.points, lines, strokeNum)) {
            setNote('');
            return w.skipQuizStroke();
          }
          missed.current.set(strokeNum, mistakesOnStroke);
          const name = `stroke ${strokeNum + 1}`;
          if (mistakesOnStroke >= TRIES) {
            setNote(`Here is ${name}. Go on with the next one.`);
            return w.skipQuizStroke();
          }
          setNote(backwards(drawnPath.points, lines, strokeNum) ? `Right line, but ${name} goes the other way.` : stage === 'trace' || mistakesOnStroke > 1 ? `Not quite. Follow the red line for ${name}.` : `Not quite. Think where ${name} starts and which way it goes.`);
        },
        onComplete: () => {
          if (!live) return;
          if (stage === 'trace') return void setTimeout(() => live && setStage('memory'), 500);
          // The first miss costs little, and a stroke that had to be shown counts as missed.
          const lost = [...missed.current.values()].reduce((n, m) => n + (m >= TRIES ? 1 : m / 4), 0);
          const value = Math.max(0, Math.round(100 * (1 - lost / lines.length) * (helpedRef.current ? 0.7 : 1)));
          chime(value >= 80 ? 'right' : 'wrong');
          setScore({ value, strokes: lines.length, slips: [...missed.current.keys()].map((n) => n + 1), helped: helpedRef.current });
        },
      });
    }
    return () => {
      live = false;
      w.cancelQuiz();
    };
  }, [stage]);
  const helpedRef = useRef(false);
  helpedRef.current = helped;

  return (
    <>
      <div className="win" style={{ gap: 4 }}>
        <h2>{stage === 'watch' ? <Cue>Watch the strokes</Cue> : <Cue>Write this character</Cue>}</h2>
        <div className="row"><span className="reading">{item.word.reading}</span><SoundButton onPlay={(rate) => say(item.word.term, lang, { word: true, reading: item.word.reading, rate })} /></div>
        <div className="mean">{item.word.meaning.split(';').slice(0, 2).join(';')}</div>
        {[...item.word.term].length > 1 && <span className="soft small">The character {score || stage !== 'memory' ? <b lang={tag(lang)}>{item.char}</b> : `number ${[...glyphs(lang, item.word.term)].indexOf(item.char) + 1}`} of this word</span>}
      </div>
      <div className="pad" ref={pad} role="img" aria-label="Drawing area" />
      {score && score.value >= 80 && <Burst count={18} y="45%" />}
      <div style={{ minHeight: 24 }} className="soft" aria-live="polite">{!score && note !== 'done' && note}</div>
      {score ? (
        <div className="win" style={{ gap: 8 }}>
          <div className="score" style={{ color: score.value >= 80 ? 'var(--right)' : 'var(--reading)' }}>{score.value}%</div>
          <p className="soft">{score.slips.length ? `${score.strokes} strokes. Look again at stroke ${score.slips.join(', ')}.` : `All ${score.strokes} strokes right the first time.`}{score.helped ? ' You looked at the character, which lowers the score.' : ''}</p>
          <div className="row">
            <button className="btn" onClick={() => writer.current?.animateCharacter()}><T>Show the strokes</T></button>
            <button className="btn" onClick={() => (setScore(null), setHelped(false), setStage('trace'))}><T>Try again</T></button>
            <button className="btn main big" onClick={() => onDone(score.value)}><Cue>Next</Cue></button>
          </div>
        </div>
      ) : stage === 'watch' ? (
        <div className="row"><button className="btn" onClick={() => writer.current?.animateCharacter()}><Icon name="undo" /> <T>Again</T></button><button className="btn main big" onClick={() => setStage('trace')}><T>Trace it</T></button></div>
      ) : (
        <div className="row">
          {stage === 'trace' ? <span className="soft">Draw over the grey character.</span> : <button className="btn" onClick={() => (setHelped(true), writer.current?.showOutline())}><T>Show the character</T></button>}
          <button className="btn bare" onClick={() => onDone(0)}><T>Skip this one</T></button>
        </div>
      )}
    </>
  );
}


