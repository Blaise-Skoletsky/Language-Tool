import HanziWriter from 'hanzi-writer';
import { useEffect, useRef, useState } from 'react';
import type { DrawCell, DrawItem } from '../../core/draw.ts';
import { backwards, fits, type Point } from '../../shared/strokes.ts';
import { get, post, raw } from '../api.ts';
import { tag, useApp, useLoad } from '../context.ts';
import { T } from '../label.tsx';
import { Icon } from '../icons.tsx';
import { Burst, Practice, SoundButton, Waiting } from '../parts.tsx';
import { chime, say, stopSound } from '../speech.ts';

/** The side of one drawing space. More characters get smaller ones, so that a word stays on one line. */
const sizeFor = (n: number) => [320, 320, 270, 230, 190][n] ?? 160;
/** After this many tries the stroke is drawn for the learner. */
const TRIES = 3;

export function Draw({ text }: { text: string }) {
  const { lang, go, refresh, reward, finishStep } = useApp();
  const { data, error } = useLoad(() => get<DrawItem[]>(`/languages/${lang.id}/draw?text=${encodeURIComponent(text)}`), [lang.id, text]);
  const [at, setAt] = useState(0);
  const [scores, setScores] = useState<(number | null)[]>([]);
  const [coins, setCoins] = useState(0);
  const close = () => (stopSound(), go('today'), refresh());
  /** A null is a character that was skipped and keeps its old score. */
  async function done(marks: (number | null)[]) {
    const chars = data![at].cells.flatMap((c, i) => (marks[i] === null ? [] : [{ char: c.char, score: marks[i]! }]));
    const all = [...scores, chars.length ? average(chars.map((c) => c.score)) : null];
    setScores(all);
    const out = await post<{ coins: number }>(`/languages/${lang.id}/draw`, { chars }).catch(() => ({ coins: 0 }));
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
      {!data && !error && <Waiting>Choosing words</Waiting>}
      {data && !data.length && <div className="win"><h1>No strokes for that yet</h1><button className="btn main big" onClick={close}><T>Done</T></button></div>}
      {item && <One key={at} item={item} onDone={done} />}
      {data && data.length > 0 && !item && (
        <div className="win">
          <h1><T>Well done</T></h1>
          <div className="row wrap" style={{ justifyContent: 'center', gap: 22 }}>
            {data.map((d, i) => <div key={i}><div className="bigterm" style={{ fontSize: d.kind === 'sentence' ? 30 : 54 }} lang={tag(lang)}>{d.text}</div><span style={{ color: (scores[i] ?? 0) >= 80 ? 'var(--right)' : 'var(--reading)' }}>{scores[i] === null ? 'Skipped' : `${scores[i]}%`}</span></div>)}
          </div>
          <p className="soft">Characters under 80% come back next time. The others wait longer each time you draw them well.</p>
          <button className="btn main big" onClick={close}><T>Done</T></button>
        </div>
      )}
    </Practice>
  );
}

const average = (n: number[]) => Math.round(n.reduce((a, b) => a + b, 0) / n.length);

interface Mark {
  value: number;
  strokes: number;
  slips: number[];
  helped: boolean;
}

type Stage = 'watch' | 'trace' | 'memory';

/** The space for one character. It keeps its own count of missed strokes. */
function Pad({ cell, size, stage, helped, onReady, onNote, onDone }: { cell: DrawCell; size: number; stage: Stage; helped: boolean; onReady: (w: HanziWriter) => void; onNote: (text: string) => void; onDone: (mark: Mark) => void }) {
  const pad = useRef<HTMLDivElement>(null);
  const latest = useRef({ helped, onNote, onDone });
  latest.current = { helped, onNote, onDone };

  useEffect(() => {
    const box = pad.current!;
    box.replaceChildren();
    const missed = new Map<number, number>();
    let live = true;
    let lines: Point[][] = [];
    const note = (text: string) => latest.current.onNote(text);
    const w = HanziWriter.create(box, cell.char, {
      width: size, height: size, padding: size / 18, showCharacter: false, showOutline: stage !== 'memory', strokeColor: '#23313a', outlineColor: '#d5d3ca', drawingColor: '#23313a', highlightColor: '#e2574c', radicalColor: null,
      drawingWidth: (22 * 320) / size, strokeAnimationSpeed: 1.3, delayBetweenStrokes: 180, showHintAfterMisses: stage === 'memory' ? 2 : 1,
      // The library's own check is switched off, because fits() below decides.
      leniency: 0,
      charDataLoader: (char, done) => void raw('GET', `/strokes?char=${encodeURIComponent(char)}`).then((r) => r.json()).then((d) => {
        lines = d.medians.map((s: number[][]) => s.map(([x, y]) => ({ x, y })));
        done(d);
      }),
    });
    onReady(w);
    if (stage !== 'watch') {
      w.quiz({
        onMistake: ({ strokeNum, mistakesOnStroke, drawnPath }) => {
          if (fits(drawnPath.points, lines, strokeNum)) {
            note('');
            return w.skipQuizStroke();
          }
          missed.set(strokeNum, mistakesOnStroke);
          const name = `stroke ${strokeNum + 1}`;
          if (mistakesOnStroke >= TRIES) {
            note(`Here is ${name}. Go on with the next one.`);
            return w.skipQuizStroke();
          }
          note(backwards(drawnPath.points, lines, strokeNum) ? `Right line, but ${name} goes the other way.` : stage === 'trace' || mistakesOnStroke > 1 ? `Not quite. Follow the red line for ${name}.` : `Not quite. Think where ${name} starts and which way it goes.`);
        },
        onComplete: () => {
          if (!live) return;
          const { helped, onDone } = latest.current;
          // The first miss costs little, and a stroke that had to be shown counts as missed.
          const lost = [...missed.values()].reduce((n, m) => n + (m >= TRIES ? 1 : m / 4), 0);
          onDone({ value: Math.max(0, Math.round(100 * (1 - lost / lines.length) * (helped ? 0.7 : 1))), strokes: lines.length, slips: [...missed.keys()].map((n) => n + 1), helped });
        },
      });
    }
    return () => {
      live = false;
      w.cancelQuiz();
    };
  }, []);
  return <div className="pad" style={{ width: size, height: size }} ref={pad} role="img" aria-label="Drawing area" />;
}

/** Watch a word with new characters, trace it, then write all of it from memory. Only the last one is scored. */
function One({ item, onDone }: { item: DrawItem; onDone: (marks: (number | null)[]) => void }) {
  const { lang } = useApp();
  const { cells } = item;
  const many = cells.length > 1;
  const sentence = item.kind === 'sentence';
  const writers = useRef<HanziWriter[]>([]);
  const showing = useRef(0);
  const [stage, setStage] = useState<Stage>(cells.some((c) => c.fresh) ? 'watch' : 'memory');
  const [round, setRound] = useState(0); // Each round starts with empty spaces.
  const [marks, setMarks] = useState<(Mark | null)[]>(() => cells.map(() => null));
  const [helped, setHelped] = useState<number[]>([]);
  const [note, setNote] = useState('');
  const finished = marks.every((m) => m);
  const scored = finished && stage === 'memory';
  const total = scored ? average(marks.map((m) => m!.value)) : 0;

  function begin(next: Stage) {
    showing.current++;
    setStage(next);
    setRound((n) => n + 1);
    setMarks(cells.map(() => null));
    setHelped([]);
    setNote('');
  }
  /** Draws the characters one after the other. */
  async function show() {
    const mine = ++showing.current;
    for (const w of writers.current) void w.hideCharacter({ duration: 0 });
    for (const w of writers.current) {
      if (mine !== showing.current) return;
      await w.animateCharacter();
    }
  }
  useEffect(() => {
    if (stage === 'watch') void show();
    return () => void showing.current++;
  }, [round]);
  useEffect(() => {
    if (!finished) return;
    if (stage === 'memory') return chime(total >= 80 ? 'right' : 'wrong');
    const wait = setTimeout(() => begin('memory'), 500);
    return () => clearTimeout(wait);
  }, [finished]);

  function help() {
    const next = marks.findIndex((m, i) => !m && !helped.includes(i));
    if (next < 0) return;
    setHelped([...helped, next]);
    void writers.current[next].showOutline();
  }
  // Skipping a word marks what is missing as not known. A sentence is only extra practice.
  const skip = () => onDone(marks.map((m) => (stage === 'memory' && m ? m.value : sentence ? null : 0)));
  const size = sizeFor(cells.length);
  const summary = () => {
    if (!many) {
      const m = marks[0]!;
      return `${m.slips.length ? `${m.strokes} strokes. Look again at stroke ${m.slips.join(', ')}.` : `All ${m.strokes} strokes right the first time.`}${m.helped ? ' You looked at the character, which lowers the score.' : ''}`;
    }
    const slips = marks.flatMap((m, i) => (m!.slips.length ? [`stroke ${m!.slips.join(', ')} of ${cells[i].char}`] : []));
    return `${slips.length ? `Look again at ${slips.join('; ')}.` : 'All strokes right the first time.'}${helped.length ? ` You looked at ${helped.map((i) => cells[i].char).join(', ')}, which lowers the score.` : ''}`;
  };

  return (
    <>
      <div className="win" style={{ gap: 4 }}>
        <h2>{stage === 'watch' ? <T>Watch the strokes</T> : sentence ? <T>Write this sentence</T> : many ? <T>Write this word</T> : <T>Write this character</T>}</h2>
        <div className="row"><span className="reading">{item.word.reading}</span><SoundButton onPlay={(rate) => say(item.word.term, lang, { word: !sentence, reading: item.word.reading, rate })} /></div>
        <div className="mean">{sentence ? item.word.meaning : item.word.meaning.split(';').slice(0, 2).join(';')}</div>
      </div>
      <div className="pads" lang={tag(lang)}>
        {cells.map((cell, i) => (
          <div className="group" key={`${round}-${i}`}>
            {!i && item.before && <span className="given">{item.before}</span>}
            <div className="cell">
              <Pad
                cell={cell} size={size} stage={stage} helped={helped.includes(i)}
                onReady={(w) => (writers.current[i] = w)}
                onNote={(text) => setNote(text && many ? `Character ${i + 1}: ${text}` : text)}
                onDone={(mark) => (setNote(''), setMarks((all) => all.map((m, j) => (j === i ? mark : m))))}
              />
              {scored && many && <b style={{ color: marks[i]!.value >= 80 ? 'var(--right)' : 'var(--reading)' }}>{marks[i]!.value}%</b>}
            </div>
            {cell.after && <span className="given">{cell.after}</span>}
          </div>
        ))}
      </div>
      {scored && total >= 80 && <Burst count={18} y="45%" />}
      <div style={{ minHeight: 24 }} className="soft" aria-live="polite">{!scored && note}</div>
      {scored ? (
        <div className="win" style={{ gap: 8 }}>
          <div className="score" style={{ color: total >= 80 ? 'var(--right)' : 'var(--reading)' }}>{total}%</div>
          <p className="soft">{summary()}</p>
          <div className="row">
            <button className="btn" onClick={show}><T>Show the strokes</T></button>
            <button className="btn" onClick={() => begin(sentence ? 'memory' : 'trace')}><T>Try again</T></button>
            <button className="btn main big" onClick={() => onDone(marks.map((m) => m!.value))}><T>Next</T></button>
          </div>
        </div>
      ) : stage === 'watch' ? (
        <div className="row"><button className="btn" onClick={show}><Icon name="undo" /> <T>Again</T></button><button className="btn main big" onClick={() => begin('trace')}><T>Trace it</T></button></div>
      ) : (
        <div className="row">
          {stage === 'trace' ? <span className="soft">{many ? 'Draw over the grey characters.' : 'Draw over the grey character.'}</span> : <button className="btn" onClick={help}><T>Show the character</T></button>}
          <button className="btn bare" onClick={skip}><T>Skip this one</T></button>
        </div>
      )}
    </>
  );
}
