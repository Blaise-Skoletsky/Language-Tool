import type { PathUnit } from '../../core/lessons.ts';
import { get } from '../api.ts';
import { plural, STAGE_HUE, STAGES, useApp, useLoad } from '../context.ts';
import { Icon, type IconName } from '../icons.tsx';
import { hueOf, Ring } from '../parts.tsx';
import type { StudyCard } from '../../core/types.ts';

const SIDES = ['written', 'reading', 'meaning', 'sound', 'picture'] as const;

export function Today() {
  const { lang, home, focus, go, version } = useApp();
  const { data: next } = useLoad(() => get<StudyCard | { done: true }>(`/languages/${lang.id}/next`), [lang.id, version]);
  const { data: trail } = useLoad(() => (home?.hasLists ? get<{ units: PathUnit[]; current: number; total: number }>(`/languages/${lang.id}/path`) : Promise.resolve(null)), [lang.id, version, home?.hasLists]);
  if (!home) return null;
  const counts = next && !('done' in next) ? next.counts : null;
  const due = counts ? counts.fresh + counts.learning + counts.review : 0;
  const lesson = trail?.units.flatMap((u) => u.lessons).find((l) => l.state === 'open');
  const gate = trail?.units.find((u) => u.checkpoint === 'open');
  const plans: { icon: IconName; hue: string; name: string; about: string; act: () => void }[] = [
    { icon: 'listen', hue: 'var(--sound)', name: 'Listen', about: 'Sentences built from your words', act: () => focus({ kind: 'listen' }) },
    { icon: 'talk', hue: 'var(--written)', name: 'Talk', about: 'A conversation at your level', act: () => go('talk') },
    { icon: 'read', hue: 'var(--picture)', name: 'Read', about: 'Mostly words you know, a few new', act: () => go('read') },
  ];
  return (
    <div className="page">
      <section className="go">
        <Ring size={92} width={13} parts={SIDES.map((s) => ({ hue: hueOf(s), fill: due ? home.stats.today / (home.stats.today + due) : home.stats.today ? 1 : 0 }))} />
        <div className="grow stack" style={{ gap: 4 }}>
          <h1>{due ? `${plural(due, 'card')} to go` : home.stats.today ? 'Cards done for today' : gate ? `Checkpoint ${gate.number} is open` : lesson ? 'Start with a lesson' : 'Make your first deck'}</h1>
          <p className="soft">
            {counts ? [counts.review && `${counts.review} to review`, counts.learning && `${counts.learning} still learning`, counts.fresh && `${counts.fresh} new`].filter(Boolean).join(', ') : home.stats.today ? `You answered ${home.stats.today} today. Pick something else, or come back tomorrow.` : lesson ? 'Eight words at a time. What you meet comes back in your cards.' : 'Ask for any set of words, or bring in an Anki deck.'}
          </p>
        </div>
        {due ? <button className="btn main big" onClick={() => focus({ kind: 'cards' })}>Study cards</button>
          : gate ? <button className="btn main big" onClick={() => focus({ kind: 'checkpoint', number: gate.number })}>Take it</button>
          : lesson ? <button className="btn main big" onClick={() => focus({ kind: 'lesson', number: lesson.number })}>Start lesson</button>
          : <button className="btn main big" onClick={() => go('cards')}>Make a deck</button>}
      </section>
      <div className="today">
        <section>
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
            <div className="row between wide"><h2>Your words</h2><button className="btn bare" onClick={() => go('words')}>See all</button></div>
            <StageBar counts={home.counts} />
          </div>
          <div className="panel wide">
            <h2 style={{ marginBottom: 8 }}>Also today</h2>
            <div className="plan">{plans.map((p) => (
              <button key={p.name} onClick={p.act} style={{ ['--hue' as string]: p.hue, marginInline: -10, width: 'calc(100% + 20px)' }}><Icon name={p.icon} /><span><b>{p.name}</b><span className="small soft">{p.about}</span></span></button>
            ))}</div>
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
  const side = unit.number % 2 ? 1 : -1;
  return (
    <div>
      <div className="unit-head"><h2>Unit {unit.number}</h2><span className="soft">{unit.band}</span></div>
      <div className="trail">
        {unit.lessons.map((l, i) => (
          <div key={l.number} className={`node-row ${side < 0 ? 'flip' : ''}`} style={{ translate: `${side * -SWAY[i]}px 0` }}>
            <button className={`node ${l.state}`} disabled={l.state === 'locked'} onClick={() => focus({ kind: 'lesson', number: l.number })} aria-label={`Lesson ${l.number}, ${l.state === 'done' ? 'done, practise again' : l.state === 'open' ? 'start' : 'locked'}`}>
              <Ring size={78} width={9} parts={SIDES.map((s) => ({ hue: hueOf(s), fill: l.state === 'done' ? 1 : 0 }))} />
              <span className="core">{l.state === 'locked' ? l.number : <span lang={lang.code} style={{ fontSize: Math.max(10, Math.min(24, 42 / (l.words[0]?.length || 1))) }}>{l.words[0]}</span>}</span>
              {l.state !== 'locked' && <span className="hint"><b>Lesson {l.number}</b><span lang={lang.code}>{l.words.slice(0, 4).join(lang.code === 'zh' ? '、' : ', ')}</span></span>}
            </button>
          </div>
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
