import { Road } from '../scene.tsx';
import { Fragment, useEffect, useRef } from 'react';
import type { PathStep, PathUnit, StepKind } from '../../core/lessons.ts';
import { get, post } from '../api.ts';
import { glyphs, plural, STAGE_HUE, STAGES, useApp, useLoad, tag } from '../context.ts';
import { Icon, type IconName } from '../icons.tsx';
import { hueOf, Ring } from '../parts.tsx';
import type { StudyCard } from '../../core/types.ts';

const SIDES = ['written', 'reading', 'meaning', 'sound', 'picture'] as const;

export const STEPS: Record<StepKind, { name: string; about: string; icon: IconName; hue: string }> = {
  draw: { name: 'Draw', about: 'Write characters from your words', icon: 'draw', hue: 'var(--written)' },
  listen: { name: 'Listen', about: 'Sentences built from your words', icon: 'listen', hue: 'var(--sound)' },
  grammar: { name: 'Grammar', about: 'How it differs from your language', icon: 'grammar', hue: 'var(--reading)' },
  read: { name: 'Read', about: 'A text at your level', icon: 'read', hue: 'var(--picture)' },
  talk: { name: 'Talk', about: 'A short conversation', icon: 'talk', hue: 'var(--meaning)' },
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
  const { lang, home, focus, go, version, run, refresh, startStep, showPlace } = useApp();
  const { data: next } = useLoad(() => get<StudyCard | { done: true }>(`/languages/${lang.id}/next`), [lang.id, version]);
  const { data: trail } = useLoad(() => (home?.hasLists ? get<{ units: PathUnit[]; current: number; total: number }>(`/languages/${lang.id}/path`) : Promise.resolve(null)), [lang.id, version, home?.hasLists]);
  // The scene is the one of the unit in the middle of the window.
  const course = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!trail) return;
    const stage = course.current!.closest('.stage')!;
    const look = () => {
      const middle = stage.getBoundingClientRect().top + stage.clientHeight / 2;
      const at = [...course.current!.querySelectorAll('.unit')].findLastIndex((u) => u.getBoundingClientRect().top < middle);
      const unit = trail.units[Math.max(0, at)];
      if (unit) showPlace(unit.number, unit.topic);
    };
    look();
    stage.addEventListener('scroll', look, { passive: true });
    return () => stage.removeEventListener('scroll', look);
  }, [trail]);
  if (!home) return null;
  const counts = next && !('done' in next) ? next.counts : null;
  const due = counts ? counts.fresh + counts.learning + counts.review : 0;
  const up = trail ? nextUp(trail.units) : null;
  const kind = up?.step && STEPS[up.step.kind];
  const skip = () => run(async () => (await post(`/languages/${lang.id}/step`, { unit: up!.unit.number, kind: up!.step!.kind, state: 'skipped' }), await refresh()));
  return (
    <div className="page today-page">
      <section className="go">
        <Ring size={92} width={13} parts={SIDES.map((s) => ({ hue: hueOf(s), fill: due ? home.stats.today / (home.stats.today + due) : home.stats.today ? 1 : 0 }))} />
        <div className="grow stack" style={{ gap: 4 }}>
          <h1>{due ? `${plural(due, 'card')} to go` : up?.gate ? `Checkpoint ${up.unit.number} is open` : kind ? `Next: ${kind.name}` : up ? 'Next: new words' : 'Make a deck'}</h1>
          <p className="soft">
            {counts ? [counts.review && `${counts.review} to review`, counts.learning && `${counts.learning} still learning`, counts.fresh && `${counts.fresh} new`].filter(Boolean).join(', ') : kind ? `${up!.step!.title || kind.about}. You can skip this part.` : up ? 'Eight words at a time. What you meet comes back in your cards.' : 'Ask for any set of words, or bring in an Anki deck.'}
          </p>
        </div>
        <div className="now-box">
          {due > 0 && <button className="btn main big" onClick={() => focus({ kind: 'cards' })}>Study cards</button>}
          {up?.gate ? <button className={`btn big ${due ? '' : 'main'}`} onClick={() => focus({ kind: 'checkpoint', number: up.unit.number })}>Take it</button>
            : up?.lesson ? <button className={`btn big ${due ? '' : 'main'}`} onClick={() => focus({ kind: 'lesson', number: up.lesson! })}>{due ? 'Next lesson' : 'Start lesson'}</button>
            : up?.step ? <><button className={`btn big ${due ? '' : 'main'}`} onClick={() => startStep(up.unit.number, up.step!.kind)}>{due ? `Next: ${kind!.name}` : 'Start'}</button><button className="btn bare" onClick={skip}>Skip</button></>
            : !due && <button className="btn main big" onClick={() => go('cards')}>Make a deck</button>}
        </div>
      </section>
      <div className="today">
        <section ref={course}>
          {trail ? trail.units.map((u) => <Unit key={u.number} unit={u} />) : !home.hasLists && (
            <div className="panel stack"><h2>No lesson path for {lang.name} yet</h2><p className="soft">Everything else works. Make a deck and your words will drive listening, talking and reading.</p><button className="btn" onClick={() => go('cards')}>Make a deck</button></div>
          )}
        </section>
        <aside className="stack">
          {home.level && (
            <div className="panel stack wide">
              <div className="row between wide"><h2>{home.level.label}</h2>{home.level.next && <span className="soft small">{Math.round(home.level.progress * 100)}% of the way to {home.level.next}</span>}</div>
              <div className="levels">{home.level.bands.map((b) => <div key={b.label} title={`${b.label}: ${b.known} of ${b.total} words. ${b.about}`}><div className="bar"><i style={{ width: `${(100 * b.known) / b.total}%` }} /></div>{b.label.replace('HSK ', '')}</div>)}</div>
              {!home.level.official && <p className="small soft">Estimated from how common your words are.</p>}
            </div>
          )}
          <div className="panel stack wide">
            <div className="row between wide"><h2>Your words</h2><button className="btn bare" onClick={() => go('dictionary')}>See all</button></div>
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
      <div className="legend">{stages.map(({ s, n }) => <span key={s}><i style={{ background: STAGE_HUE[s] }} />{STAGES[s]} <b>{n.toLocaleString('en')}</b></span>)}</div>
    </>
  );
}

function Forecast({ days, recall }: { days: number[]; recall: number | null }) {
  const most = Math.max(...days, 1);
  if (!days.some(Boolean)) return null;
  const name = (i: number) => new Date(Date.now() + i * 86_400_000).toLocaleDateString('en', { weekday: 'short' });
  return (
    <div className="panel stack wide">
      <h2>Coming back this week</h2>
      <div className="row wide" style={{ alignItems: 'flex-end', gap: 8 }}>
        {days.map((n, i) => (
          <div key={i} className="grow" style={{ textAlign: 'center' }}>
            <div className="small">{n || ''}</div>
            <div style={{ height: 4 + (56 * n) / most, background: i ? 'var(--line)' : 'var(--accent)', borderRadius: '4px 4px 0 0' }} />
            <div className="small soft">{i ? name(i) : 'Now'}</div>
          </div>
        ))}
      </div>
      {recall !== null && <p className="small soft">You remembered {Math.round(recall * 100)}% of cards in the last 30 days.</p>}
    </div>
  );
}

const SWAY = [0, 56, 84, 56, 0];

function Unit({ unit }: { unit: PathUnit }) {
  const { lang, focus } = useApp();
  // The path always leans right, so the scene shows on its left.
  const side = 1;
  const lean = (i: number) => side * -SWAY[i];
  const between = (i: number) => side * -((SWAY[i] + (SWAY[i + 1] ?? 0)) / 2);
  const extras = (i: number) => unit.steps.filter((s) => s.after === i + 1);
  const rows = [
    ...unit.lessons.flatMap((l, i) => [{ x: lean(i), height: 104, open: l.state !== 'locked' }, ...extras(i).map((s) => ({ x: between(i), height: 80, open: s.state !== 'locked' }))]),
    { x: 0, height: 104, open: unit.checkpoint !== 'locked' },
  ];
  const stops = rows.map(({ x, height }) => ({ x, height }));
  const reached = rows.findLastIndex((r) => r.open);
  return (
    <div className="unit">
      <div className="unit-head"><h2>{unit.title || `Unit ${unit.number}`}</h2><span className="soft">{unit.title ? `Unit ${unit.number}, ${unit.band}` : unit.band}</span></div>
      <div className="trail">
        <Road stops={stops} reached={reached} />
        {unit.lessons.map((l, i) => (
          <Fragment key={l.number}>
          <div className={`node-row ${side < 0 ? 'flip' : ''}`} style={{ translate: `${lean(i)}px 0` }}>
            <button className={`node ${l.state}`} disabled={l.state === 'locked'} onClick={() => focus({ kind: 'lesson', number: l.number })} aria-label={`Lesson ${l.number}, ${l.state === 'done' ? 'done, practise again' : l.state === 'open' ? 'start' : 'locked'}`}>
              <Ring size={78} width={9} parts={SIDES.map((s) => ({ hue: hueOf(s), fill: l.state === 'done' ? 1 : 0 }))} />
              <span className="core">{l.state === 'locked' ? l.number : <span lang={tag(lang)} style={{ fontSize: Math.max(10, Math.min(24, 42 / (l.words[0]?.length || 1))) }}>{glyphs(lang, l.words[0] ?? '')}</span>}</span>
              {l.state !== 'locked' && <span className="hint"><b>Lesson {l.number}</b><span lang={tag(lang)}>{glyphs(lang, l.words.slice(0, 4).join(lang.code === 'zh' ? '、' : ', '))}</span></span>}
            </button>
          </div>
          {extras(i).map((x) => <Extra key={x.kind} unit={unit.number} step={x} flip={side < 0} shift={between(i)} />)}
          </Fragment>
        ))}
        <div className={`node-row ${side < 0 ? 'flip' : ''}`}>
          <button className={`node gate ${unit.checkpoint}`} disabled={unit.checkpoint === 'locked'} onClick={() => focus({ kind: 'checkpoint', number: unit.number })} aria-label={`Checkpoint ${unit.number}, ${unit.checkpoint}`}>
            <span className="core"><Icon name={unit.checkpoint === 'done' ? 'star' : unit.checkpoint === 'open' ? 'flag' : 'lock'} /></span>
            {unit.checkpoint !== 'locked' && <span className="hint"><b>Checkpoint</b>{unit.checkpoint === 'done' ? 'Passed' : '80% opens the next unit'}</span>}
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
        <span className="hint"><b>{s.name}</b>{step.state === 'skipped' ? 'Skipped. You can still do it' : step.title || s.about}</span>
      </button>
    </div>
  );
}
