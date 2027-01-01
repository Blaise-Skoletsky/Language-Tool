import { Fragment, useEffect } from 'react';
import type { PathStep, PathUnit, StepKind } from '../../core/lessons.ts';
import { get, post } from '../api.ts';
import { glyphs, STAGE_HUE, STAGES, useApp, useLoad, tag } from '../context.ts';
import { T, useLabels } from '../label.tsx';
import { Icon, type IconName } from '../icons.tsx';
import { hueOf, Ring } from '../parts.tsx';
import { makesSounds } from '../speech.ts';
import type { PartReady, Ready } from '../../core/stock.ts';
import type { StudyCard } from '../../core/types.ts';

const SIDES = ['written', 'reading', 'meaning', 'sound', 'picture'] as const;

export const STEPS: Record<StepKind, { name: string; next: string; about: string; icon: IconName; hue: string }> = {
  draw: { name: 'Draw', next: 'Next: Draw', about: 'Write characters from your words', icon: 'draw', hue: 'var(--written)' },
  listen: { name: 'Listen', next: 'Next: Listen', about: 'Sentences built from your words', icon: 'listen', hue: 'var(--sound)' },
  grammar: { name: 'Grammar', next: 'Next: Grammar', about: 'How it differs from your language', icon: 'grammar', hue: 'var(--reading)' },
  read: { name: 'Read', next: 'Next: Read', about: 'A text at your level', icon: 'read', hue: 'var(--picture)' },
  talk: { name: 'Talk', next: 'Next: Talk', about: 'A short conversation', icon: 'talk', hue: 'var(--meaning)' },
  write: { name: 'Write', next: 'Next: Write', about: 'Answer a question in your own words', icon: 'write', hue: 'var(--written)' },
};

/** What comes next on the path: a word lesson, one of the other steps, or the checkpoint. */
function nextUp(units: PathUnit[]) {
  const unit = units.find((u) => u.checkpoint !== 'done');
  if (!unit) return null;
  for (let i = 0; i <= unit.lessons.length; i++) {
    const step = unit.steps.find((s) => s.after === i && s.state === 'open');
    if (step) return { unit, step };
    if (unit.lessons[i]?.state === 'open') return { unit, lesson: unit.lessons[i].number };
  }
  return unit.checkpoint === 'open' ? { unit, gate: true } : null;
}

export function Today() {
  const { lang, home, focus, go, version, run, refresh, startStep } = useApp();
  const { data: next } = useLoad(() => get<StudyCard | { done: true }>(`/languages/${lang.id}/next`), [lang.id, version]);
  const { data: trail } = useLoad(() => (home?.hasLists ? get<{ units: PathUnit[]; current: number; total: number }>(`/languages/${lang.id}/path`) : Promise.resolve(null)), [lang.id, version, home?.hasLists]);
  const { data: ready, again } = useLoad(() => (home?.hasLists ? get<Ready>(`/languages/${lang.id}/ready`) : Promise.resolve(null)), [lang.id, version, home?.hasLists]);
  const stock = ready && withStates(ready, lang.code);
  useEffect(() => {
    if (!stock || (!stock.preparing && stock.units.every((u) => u.parts.every((p) => p.state === 'ready')))) return;
    const t = setTimeout(again, 4000);
    return () => clearTimeout(t);
  }, [ready]);
  if (!home) return null;
  const counts = next && !('done' in next) ? next.counts : null;
  const due = counts ? counts.fresh + counts.learning + counts.review : 0;
  const up = trail ? nextUp(trail.units) : null;
  const kind = up?.step && STEPS[up.step.kind];
  const upPart = up ? partOf(stock, up.unit.number, up.step ? up.step.kind : `lesson ${up.lesson ?? 0}`) : undefined;
  // The first word of the lesson the learner is on.
  const word = up?.unit.lessons.findLast((l) => l.state !== 'locked')?.words[0];
  const skip = () => run(async () => (await post(`/languages/${lang.id}/step`, { unit: up!.unit.number, kind: up!.step!.kind, state: 'skipped' }), await refresh()));
  return (
    <div className="page">
      <section className="go">
        <div className="grow stack" style={{ gap: 4 }}>
          <h1>{due === 1 ? '1 card to go' : due ? <T n={due}>{'{n} cards to go'}</T> : up?.gate ? <T n={up.unit.number}>{'Checkpoint {n} is open'}</T> : <T>{kind ? kind.next : up ? 'Next: new words' : 'Make a deck'}</T>}</h1>
          <p className="soft">
            {counts ? ([['{n} to review', counts.review], ['{n} still learning', counts.learning], ['{n} new', counts.fresh]] as const).filter(([, n]) => n).map(([text, n], i) => <Fragment key={text}>{i > 0 && ', '}<T n={n}>{text}</T></Fragment>)
              : kind ? <>{up!.step!.title || <T>{kind.about}</T>}. <T>You can skip this part.</T></> : <T>{up ? 'Eight words at a time. What you meet comes back in your cards.' : 'Ask for any set of words, or bring in an Anki deck.'}</T>}
          </p>
        </div>
        {word && (
          <div className="hero" aria-hidden="true">
            <Ring size={200} width={11} parts={SIDES.map((s) => ({ hue: hueOf(s), fill: 1 }))} />
            <span lang={tag(lang)} style={{ fontSize: Math.min(80, 150 / [...word].length ** 0.85) }}>{glyphs(lang, word)}</span>
          </div>
        )}
        <div className="now-box">
          {due > 0 && <button className="btn main big" onClick={() => focus({ kind: 'cards' })}><T>Study cards</T></button>}
          {up?.gate ? <button className={`btn big ${due ? '' : 'main'}`} onClick={() => focus({ kind: 'checkpoint', number: up.unit.number })}><T>Take it</T></button>
            : up?.lesson ? <button className={`btn big ${due ? '' : 'main'}`} onClick={() => focus({ kind: 'lesson', number: up.lesson! })}><T>{due ? 'Next lesson' : 'Start lesson'}</T></button>
            : up?.step ? <><button className={`btn big ${due ? '' : 'main'}`} onClick={() => startStep(up.unit.number, up.step!.kind)}><T>{due ? kind!.next : 'Start'}</T></button><button className="btn bare" onClick={skip}><T>Skip</T></button></>
            : !due && <button className="btn main big" onClick={() => go('cards')}><T>Make a deck</T></button>}
          <StateLine part={upPart} count />
        </div>
      </section>
      <div className="today">
        <section>
          {trail ? trail.units.map((u) => <Unit key={u.number} unit={u} stock={stock} />) : !home.hasLists && (
            <div className="panel stack"><h2>No lesson path for {lang.name} yet</h2><p className="soft">Everything else works. Make a deck and your words will drive listening, talking and reading.</p><button className="btn" onClick={() => go('cards')}><T>Make a deck</T></button></div>
          )}
        </section>
        <aside className="stack">
          {home.level && (
            <div className="panel stack wide">
              <div className="row between wide"><h2>{home.level.label}</h2>{home.level.next && <span className="soft small">{Math.round(home.level.progress * 100)}% of the way to {home.level.next}</span>}</div>
              <div className="levels">{home.level.bands.map((b) => <div key={b.label} title={`${b.label}: ${b.known} of ${b.total} words. ${b.about}`}><div className="bar"><i style={{ width: `${(100 * b.known) / b.total}%` }} /></div>{b.label.replace('HSK ', '')}</div>)}</div>
              {!home.level.official && <p className="small soft"><T>Estimated from how common your words are.</T></p>}
            </div>
          )}
          <div className="panel stack wide">
            <div className="row between wide"><h2><T>Your words</T></h2><button className="btn bare" onClick={() => go('dictionary')}><T>See all</T></button></div>
            <StageBar counts={home.counts} />
          </div>
          {home.mixups.count > 0 && (
            <div className="panel stack wide">
              <h2><T>Words you mix up</T></h2>
              <div className="row wrap" style={{ gap: 8 }}>{home.mixups.pairs.map(([a, b]) => <span key={`${a} ${b}`} className="chip" style={{ cursor: 'default' }} lang={tag(lang)}>{glyphs(lang, a)} / {glyphs(lang, b)}</span>)}</div>
              <button className="btn" onClick={() => focus({ kind: 'lookalikes' })}><T>Practise it</T></button>
            </div>
          )}
          <Forecast days={home.stats.forecast} recall={home.stats.recall} />
        </aside>
      </div>
    </div>
  );
}

export function StageBar({ counts }: { counts: Record<keyof typeof STAGES, number> }) {
  const stages = (['known', 'confident', 'learning', 'unknown'] as const).map((s) => ({ s, n: counts[s] }));
  return (
    <>
      <div className="stagebar" style={{ background: 'var(--deep)' }}>{stages.map(({ s, n }) => n > 0 && <div key={s} style={{ flex: n, background: STAGE_HUE[s], minWidth: 5 }} />)}</div>
      <div className="legend">{stages.map(({ s, n }) => <span key={s}><i style={{ background: STAGE_HUE[s] }} /><T>{STAGES[s]}</T> <b>{n.toLocaleString('en')}</b></span>)}</div>
    </>
  );
}

function Forecast({ days, recall }: { days: number[]; recall: number | null }) {
  const most = Math.max(...days, 1);
  const { lang } = useApp();
  const now = useLabels().find('Now').ready;
  if (!days.some(Boolean)) return null;
  const name = (i: number) => new Date(Date.now() + i * 86_400_000).toLocaleDateString(now ? tag(lang) : 'en', { weekday: 'short' });
  return (
    <div className="panel stack wide">
      <h2><T>Coming back this week</T></h2>
      <div className="row wide" style={{ alignItems: 'flex-end', gap: 8 }}>
        {days.map((n, i) => (
          <div key={i} className="grow" style={{ textAlign: 'center' }}>
            <div className="small">{n || ''}</div>
            <div style={{ height: 4 + (56 * n) / most, background: i ? 'var(--line)' : 'var(--accent)', borderRadius: '4px 4px 0 0' }} />
            <div className="small soft">{i ? name(i) : <T>Now</T>}</div>
          </div>
        ))}
      </div>
      {recall !== null && <p className="small soft">You remembered {Math.round(recall * 100)}% of cards in the last 30 days.</p>}
    </div>
  );
}

const SWAY = [0, 56, 84, 56, 0];

/** The line that joins the lessons. */
function Road({ stops }: { stops: { x: number; height: number }[] }) {
  let y = 0;
  const at = stops.map((s) => {
    const p = [s.x, y + s.height / 2];
    y += s.height;
    return p;
  });
  const line = (points: number[][]) => points.map(([x, py], i) => {
    if (!i) return `M${x} ${py}`;
    const [fromX, fromY] = points[i - 1];
    const mid = (fromY + py) / 2;
    return `C${fromX} ${mid} ${x} ${mid} ${x} ${py}`;
  }).join('');
  return (
    <svg className="road" width="2" height={y} aria-hidden="true">
      <path d={line(at)} />
    </svg>
  );
}

type State = 'ready' | 'making' | 'waiting';

interface Stop extends PartReady {
  state: State;
}
interface Stock extends Omit<Ready, 'units'> {
  units: { unit: number; parts: Stop[] }[];
}

/** Says of each part whether it opens without a wait. Without a voice the app makes no sounds of its own, so none are missing. */
function withStates(stock: Ready, code: string): Stock {
  const voice = makesSounds(code);
  let speaking = false; // Sounds are made one at a time, in the order of the path.
  const state = (p: PartReady): State => {
    if (!p.written) return p.making ? 'making' : 'waiting';
    if (!voice || p.sounds >= p.of) return 'ready';
    if (speaking) return 'waiting';
    speaking = true;
    return 'making';
  };
  return { ...stock, units: stock.units.map((u) => ({ ...u, parts: u.parts.map((p) => ({ ...p, state: state(p) })) })) };
}
const partOf = (stock: Stock | null, unit: number, key: PartReady['key']) => stock?.units.find((u) => u.unit === unit)?.parts.find((p) => p.key === key);

const STATE_TEXT = { ready: 'Ready', making: 'Getting ready', waiting: 'Not ready yet' } as const;
const soundsLeft = (p: PartReady) => (p.written && p.sounds < p.of ? `: sounds ${p.sounds} of ${p.of}` : '');

const StateIcon = ({ state }: { state: State }) => (state === 'ready' ? <Icon name="check" /> : state === 'making' ? <i className="spin" /> : null);

/** The mark on a stop of the path. */
const Mark = ({ part }: { part: Stop | undefined }) =>
  part ? <span className={`mark ${part.state}`} title={STATE_TEXT[part.state] + (part.state === 'ready' ? '' : soundsLeft(part))}><StateIcon state={part.state} /></span> : null;

/** The same in words. */
const StateLine = ({ part, count }: { part: Stop | undefined; count?: boolean }) =>
  part ? <span className={`state ${part.state}`}><StateIcon state={part.state} /><span><T>{STATE_TEXT[part.state]}</T>{count && part.state === 'making' && soundsLeft(part)}</span></span> : null;

/** How much of a unit can be opened without a wait. */
function Progress({ unit, stock }: { unit: PathUnit; stock: Stock | null }) {
  if (!stock || unit.checkpoint === 'done') return null;
  const own = stock.units.find((u) => u.unit === unit.number);
  if (!own) return <p className="ready small soft"><T>This unit gets ready when you come close to it.</T></p>;
  const done = own.parts.filter((p) => p.state === 'ready').length;
  if (done === own.parts.length) return <p className="ready small has"><Icon name="check" /> <T>All of it is ready</T></p>;
  const share = own.parts.reduce((n, p) => n + (p.state === 'ready' ? 1 : p.written && p.of ? (0.5 + p.sounds / p.of / 2) : 0), 0) / own.parts.length;
  return (
    <div className="ready small soft">
      <span><T>Getting this unit ready</T></span>
      <div className="bar" role="progressbar" aria-label="Getting this unit ready" aria-valuemin={0} aria-valuemax={own.parts.length} aria-valuenow={done}><i style={{ width: `${Math.round(share * 100)}%` }} /></div>
      <span>{done}/{own.parts.length}</span>
      {stock.problem && !own.parts.some((p) => p.making) && <span className="error">{stock.problem}</span>}
    </div>
  );
}

function Unit({ unit, stock }: { unit: PathUnit; stock: Stock | null }) {
  const { lang, focus } = useApp();
  const side = unit.number % 2 ? 1 : -1;
  const lean = (i: number) => side * -SWAY[i];
  const between = (i: number) => side * -((SWAY[i] + (SWAY[i + 1] ?? 0)) / 2);
  const extras = (i: number) => unit.steps.filter((s) => s.after === i + 1);
  const stops = [
    ...unit.lessons.flatMap((l, i) => [{ x: lean(i), height: 104 }, ...extras(i).map(() => ({ x: between(i), height: 80 }))]),
    { x: 0, height: 104 },
  ];
  return (
    <div className="unit">
      <div className="unit-head"><h2>{unit.title ? <T>{unit.title}</T> : <T n={unit.number}>{'Unit {n}'}</T>}</h2><span className="soft">{unit.title && <><T n={unit.number}>{'Unit {n}'}</T>, </>}{unit.band}</span></div>
      <Progress unit={unit} stock={stock} />
      <div className="trail">
        <Road stops={stops} />
        {unit.lessons.map((l, i) => (
          <Fragment key={l.number}>
          <div className={`node-row ${side < 0 ? 'flip' : ''}`} style={{ translate: `${lean(i)}px 0` }}>
            <button className={`node ${l.state}`} disabled={l.state === 'locked'} onClick={() => focus({ kind: 'lesson', number: l.number })} aria-label={`Lesson ${l.number}, ${l.state === 'done' ? 'done, practise again' : l.state === 'open' ? 'start' : 'locked'}`}>
              <Ring size={78} width={9} parts={SIDES.map((s) => ({ hue: hueOf(s), fill: l.state === 'done' ? 1 : 0 }))} />
              <span className="core">{l.state !== 'done' ? l.number : <span lang={tag(lang)} style={{ fontSize: Math.max(10, Math.min(24, 42 / (l.words[0]?.length || 1))) }}>{glyphs(lang, l.words[0] ?? '')}</span>}</span>
              <Mark part={partOf(stock, unit.number, `lesson ${l.number}`)} />
              {l.state !== 'locked' && <span className="hint"><b><T n={l.number}>{'Lesson {n}'}</T></b>{l.state === 'done' && <span lang={tag(lang)}>{glyphs(lang, l.words.slice(0, 4).join(lang.code === 'zh' ? '、' : ', '))}</span>}{l.state === 'open' && <StateLine part={partOf(stock, unit.number, `lesson ${l.number}`)} />}</span>}
            </button>
          </div>
          {extras(i).map((x) => <Extra key={x.kind} unit={unit.number} step={x} part={partOf(stock, unit.number, x.kind)} flip={side < 0} shift={between(i)} />)}
          </Fragment>
        ))}
        <div className={`node-row ${side < 0 ? 'flip' : ''}`}>
          <button className={`node gate ${unit.checkpoint}`} disabled={unit.checkpoint === 'locked'} onClick={() => focus({ kind: 'checkpoint', number: unit.number })} aria-label={`Checkpoint ${unit.number}, ${unit.checkpoint}`}>
            <span className="core"><Icon name={unit.checkpoint === 'done' ? 'star' : unit.checkpoint === 'open' ? 'flag' : 'lock'} /></span>
            {unit.checkpoint !== 'locked' && <span className="hint"><b><T>Checkpoint</T></b><T>{unit.checkpoint === 'done' ? 'Passed' : '80% opens the next unit'}</T></span>}
          </button>
        </div>
      </div>
    </div>
  );
}

function Extra({ unit, step, part, flip, shift }: { unit: number; step: PathStep; part: Stop | undefined; flip: boolean; shift: number }) {
  const { startStep } = useApp();
  const s = STEPS[step.kind];
  return (
    <div className={`node-row step ${flip ? 'flip' : ''}`} style={{ translate: `${shift}px 0` }}>
      <button className={`node small ${step.state}`} style={{ ['--hue' as string]: s.hue }} disabled={step.state === 'locked'} onClick={() => startStep(unit, step.kind)} aria-label={`${s.name}, ${step.state}`}>
        <span className="core"><Icon name={step.state === 'done' ? 'check' : s.icon} /></span>
        <Mark part={part} />
        <span className="hint"><b><T>{s.name}</T></b>{(step.state !== 'skipped' && step.title) || <T>{step.state === 'skipped' ? 'Skipped. You can still do it' : s.about}</T>}{step.state === 'open' && <StateLine part={part} />}</span>
      </button>
    </div>
  );
}
