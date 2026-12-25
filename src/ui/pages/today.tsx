import { Fragment, useEffect } from 'react';
import type { PathStep, PathUnit, StepKind } from '../../core/lessons.ts';
import { get, post } from '../api.ts';
import { glyphs, STAGE_HUE, STAGES, useApp, useLoad, tag } from '../context.ts';
import { T, useLabels } from '../label.tsx';
import { Icon, type IconName } from '../icons.tsx';
import { hueOf, Ring } from '../parts.tsx';
import { speechReady } from '../speech.ts';
import type { UnitReady } from '../../core/stock.ts';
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
  const { data: stock, again } = useLoad(() => (home?.hasLists ? get<Stock>(`/languages/${lang.id}/ready`) : Promise.resolve(null)), [lang.id, version, home?.hasLists]);
  useEffect(() => {
    if (!stock || (!stock.preparing && stock.units.every((u) => parts(u, lang.code).every((p) => p.done >= p.total)))) return;
    const t = setTimeout(again, 4000);
    return () => clearTimeout(t);
  }, [stock]);
  if (!home) return null;
  const counts = next && !('done' in next) ? next.counts : null;
  const due = counts ? counts.fresh + counts.learning + counts.review : 0;
  const up = trail ? nextUp(trail.units) : null;
  const kind = up?.step && STEPS[up.step.kind];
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

interface Stock {
  units: UnitReady[];
  preparing: boolean;
  problem: string;
}

/** Without the speech download the app makes no sounds of its own, so none are missing. */
const parts = (u: UnitReady, code: string) => u.parts.filter((p) => p.name !== 'Sound' || speechReady(code));

/** How much of a unit is saved on this computer. */
function Ready({ unit, stock }: { unit: number; stock: Stock | null }) {
  const { lang } = useApp();
  const own = stock?.units.find((u) => u.unit === unit);
  if (!stock || !own) return null;
  const all = parts(own, lang.code);
  if (all.every((p) => p.done >= p.total)) return <p className="ready small soft"><Icon name="check" /> <T>All of it is ready</T></p>;
  return (
    <div className="ready small soft">
      <span><T>Getting this unit ready</T></span>
      {all.map((p) => (
        <span key={p.name} className={p.done >= p.total ? 'has' : ''}>
          {p.done >= p.total && <Icon name="check" />}<T>{p.name}</T>{p.done < p.total && p.total > 2 && ` ${p.done}/${p.total}`}
        </span>
      ))}
      {stock.problem && !stock.preparing && <span className="error">{stock.problem}</span>}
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
      <Ready unit={unit.number} stock={stock} />
      <div className="trail">
        <Road stops={stops} />
        {unit.lessons.map((l, i) => (
          <Fragment key={l.number}>
          <div className={`node-row ${side < 0 ? 'flip' : ''}`} style={{ translate: `${lean(i)}px 0` }}>
            <button className={`node ${l.state}`} disabled={l.state === 'locked'} onClick={() => focus({ kind: 'lesson', number: l.number })} aria-label={`Lesson ${l.number}, ${l.state === 'done' ? 'done, practise again' : l.state === 'open' ? 'start' : 'locked'}`}>
              <Ring size={78} width={9} parts={SIDES.map((s) => ({ hue: hueOf(s), fill: l.state === 'done' ? 1 : 0 }))} />
              <span className="core">{l.state !== 'done' ? l.number : <span lang={tag(lang)} style={{ fontSize: Math.max(10, Math.min(24, 42 / (l.words[0]?.length || 1))) }}>{glyphs(lang, l.words[0] ?? '')}</span>}</span>
              {l.state !== 'locked' && <span className="hint"><b><T n={l.number}>{'Lesson {n}'}</T></b>{l.state === 'done' && <span lang={tag(lang)}>{glyphs(lang, l.words.slice(0, 4).join(lang.code === 'zh' ? '、' : ', '))}</span>}</span>}
            </button>
          </div>
          {extras(i).map((x) => <Extra key={x.kind} unit={unit.number} step={x} flip={side < 0} shift={between(i)} />)}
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

function Extra({ unit, step, flip, shift }: { unit: number; step: PathStep; flip: boolean; shift: number }) {
  const { startStep } = useApp();
  const s = STEPS[step.kind];
  return (
    <div className={`node-row step ${flip ? 'flip' : ''}`} style={{ translate: `${shift}px 0` }}>
      <button className={`node small ${step.state}`} style={{ ['--hue' as string]: s.hue }} disabled={step.state === 'locked'} onClick={() => startStep(unit, step.kind)} aria-label={`${s.name}, ${step.state}`}>
        <span className="core"><Icon name={step.state === 'done' ? 'check' : s.icon} /></span>
        <span className="hint"><b><T>{s.name}</T></b>{(step.state !== 'skipped' && step.title) || <T>{step.state === 'skipped' ? 'Skipped. You can still do it' : s.about}</T>}</span>
      </button>
    </div>
  );
}
