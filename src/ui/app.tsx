import { useCallback, useEffect, useRef, useState } from 'react';
import type { Sound } from '../core/stock.ts';
import type { StepKind } from '../core/lessons.ts';
import type { DictEntry, Language, StudyCard } from '../core/types.ts';
import { get, post, put, type AppState, type Home } from './api.ts';
import { Context, type AppContext, type Focus, type Page } from './context.ts';
import { UpdateReady } from './about.tsx';
import { LanguageSwitch, T } from './label.tsx';
import { Icon, type IconName } from './icons.tsx';
import { Burst, Waiting } from './parts.tsx';
import { makesSounds, chime, clip, effects, speech, stopSound } from './speech.ts';
import { Cards } from './pages/cards.tsx';
import { Dictionary, Entry } from './pages/dictionary.tsx';
import { Draw } from './pages/draw.tsx';
import { Grammar } from './pages/grammar.tsx';
import { Checkpoint, Lesson } from './pages/lesson.tsx';
import { Listen } from './pages/listen.tsx';
import { Lookalikes } from './pages/lookalikes.tsx';
import { Read } from './pages/read.tsx';
import { Settings, Shop } from './pages/settings.tsx';
import { Placement } from './pages/placement.tsx';
import { PickLanguage, Welcome } from './pages/setup.tsx';
import { Study } from './pages/study.tsx';
import { Talk } from './pages/talk.tsx';
import { Write } from './pages/write.tsx';
import { Today } from './pages/today.tsx';

const EXTRA: [Page, string, IconName][] = [['cards', 'Cards', 'cards'], ['listen', 'Listen', 'listen'], ['draw', 'Draw', 'draw'], ['talk', 'Talk', 'talk'], ['write', 'Write', 'write'], ['read', 'Read', 'read']];

/** Labels that changed over since the last look. The first look only takes note. */
function newLabels(langId: number, home: Home): string[] {
  const key = `labels-${langId}`;
  const before = localStorage.getItem(key);
  const ready = Object.entries(home.labels).filter(([, l]) => l[2]).map(([english]) => english);
  localStorage.setItem(key, JSON.stringify(ready));
  if (before === null) return [];
  const had = new Set<string>(JSON.parse(before));
  // Long texts would not fit in the message.
  return ready.filter((e) => !had.has(e) && e.length < 30 && !e.includes('{'));
}

interface Reward {
  id: number;
  coins: number;
  big: boolean;
}

export function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [home, setHome] = useState<Home | null>(null);
  const [version, setVersion] = useState(0);
  const [page, setPage] = useState<Page>('today');
  const [drawing, setDrawing] = useState('');
  /** The page was opened as a step of the roadmap, not for extra practice. */
  const [onPath, setOnPath] = useState(false);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [adding, setAdding] = useState(false);
  const [welcome, setWelcome] = useState(false);
  const [shop, setShop] = useState(false);
  const [looked, setLooked] = useState<DictEntry | null>(null);
  const step = useRef<{ unit: number; kind: StepKind } | null>(null);
  const [fatal, setFatal] = useState('');
  const [toasts, setToasts] = useState<{ id: number; text: string; bad?: boolean }[]>([]);
  const [rewards, setRewards] = useState<Reward[]>([]);
  const ids = useRef(0);
  const greeted = useRef(new Set<number>());

  const lang = state?.languages.find((l) => String(l.id) === state.settings.language) ?? state?.languages[0];
  const langId = lang?.id;
  const languageName = useRef('');
  languageName.current = lang?.name.replace(/ \(.*/, '') ?? '';

  const reload = useCallback(async () => {
    const s = await get<AppState>('/state');
    speech.size = s.settings.speechModel || 'small';
    effects.on = localStorage.getItem('effects') !== 'false';
    document.documentElement.dataset.theme = s.settings.theme;
    setState(s);
  }, []);
  const toast = useCallback((text: string, bad?: boolean) => {
    const id = ++ids.current;
    setToasts((t) => [...t.filter((x) => x.text !== text).slice(-2), { id, text, bad }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), bad ? 8000 : 4000);
  }, []);
  const run = useCallback(async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await action();
    } catch (e) {
      toast((e as Error).message, true);
      return undefined;
    }
  }, [toast]);
  const reward = useCallback((coins: number, big = false) => {
    const id = ++ids.current;
    if (big) chime('win');
    setRewards((r) => [...r, { id, coins, big }]);
    setTimeout(() => setRewards((r) => r.filter((x) => x.id !== id)), 1700);
  }, []);
  const refresh = useCallback(async () => {
    if (!langId) return;
    await run(async () => {
      const h = await get<Home>(`/languages/${langId}/home`);
      setHome(h);
      setVersion((v) => v + 1);
      const fresh = newLabels(langId, h);
      if (fresh.length) toast(`Now in ${languageName.current}: ${fresh.slice(0, 5).join(', ')}${fresh.length > 5 ? ` and ${fresh.length - 5} more` : ''}.`);
      if (h.levelUp) {
        reward(200, true);
        toast(`You reached ${h.levelUp}!`);
      }
    });
  }, [langId, run, reward, toast]);

  useEffect(() => void reload().catch((e) => setFatal(e.message)), [reload]);
  useEffect(() => {
    if (!langId) return;
    setHome(null);
    refresh();
    // The first visit of the day opens the cards. The close button leads to everything else.
    const key = `opened-${langId}`;
    const today = new Date(Date.now() - 4 * 3_600_000).toDateString(); // The app's day starts at 4 am.
    if (!welcome && !adding && !greeted.current.has(langId) && localStorage.getItem(key) !== today) {
      get<StudyCard | { done: true }>(`/languages/${langId}/next`).then((c) => !('done' in c) && setFocus({ kind: 'cards', daily: true }), () => {});
    }
    greeted.current.add(langId);
    localStorage.setItem(key, today);
  }, [langId]);

  // While the level is being tested nobody knows yet which unit to write.
  const testing = focus?.kind === 'placement';
  // The unit is written as soon as the language is on screen, whatever is open.
  useEffect(() => {
    if (langId && !welcome && !adding && !testing) post(`/languages/${langId}/prepare`).catch(() => {});
  }, [langId, welcome, adding, !focus, testing]);

  // Its sounds are made whenever the learner is not speaking or listening, what comes next on the path first.
  const idle = !!langId && !welcome && !adding && (!focus || focus.kind === 'grammar') && page !== 'listen' && page !== 'draw';
  useEffect(() => {
    if (!idle || !lang) return;
    let live = true;
    const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
    (async () => {
      await pause(1500);
      const tried = new Set<string>();
      let failed: string[] = [];
      while (live) {
        const all = makesSounds(lang.code) ? await get<Sound[]>(`/languages/${langId}/ahead`).catch(() => []) : [];
        // Only a few at a time, because what comes first changes as the unit is written.
        const sounds = all.filter((s) => !tried.has(s.text)).slice(0, 4);
        for (const s of sounds) {
          if (!live) return;
          tried.add(s.text);
          const made = await clip(s.text, lang, s).then((c) => !!c.url, () => false);
          if (!made) failed.push(s.text);
          else if (failed.length) {
            // The voice works, so the trouble is with those texts. Nothing should wait for them.
            post(`/languages/${langId}/silent`, { texts: failed }).catch(() => {});
            failed = [];
          }
        }
        // More may arrive while the unit is being written.
        if (!sounds.length) await pause(10_000);
      }
    })();
    return () => void (live = false);
  }, [idle, langId]);

  // While a deck is being made, its progress is fetched every two seconds.
  const working = home?.jobs.some((j) => j.state === 'running');
  useEffect(() => {
    if (!working) return;
    const t = setInterval(refresh, 2000);
    return () => clearInterval(t);
  }, [working, refresh]);

  if (fatal) return <div className="setup"><p className="error">{fatal}</p></div>;
  if (!state) return <div className="setup"><Waiting>Opening</Waiting></div>;
  const added = async (l: Language) => {
    greeted.current.add(l.id);
    setWelcome(true);
    setAdding(false);
    setPage('today');
    await reload();
  };
  if (!lang || adding) return <PickLanguage state={state} onAdded={added} onClose={lang ? () => setAdding(false) : undefined} />;

  const canDraw = lang.code === 'zh' || lang.code === 'yue';
  const go = (p: Page) => (stopSound(), setDrawing(''), setOnPath(false), setPage(p));
  const draw = (text: string) => (go('draw'), setFocus(null), setLooked(null), setDrawing(text));
  const shown = page === 'draw' && !canDraw ? 'today' : page;
  const startStep = (unit: number, kind: StepKind) => {
    step.current = { unit, kind };
    if (kind === 'grammar') setFocus({ kind, unit });
    else {
      go(kind);
      setOnPath(true);
    }
  };
  const finishStep = (kind: StepKind) => {
    const s = step.current;
    if (s?.kind !== kind) return;
    step.current = null;
    run(async () => {
      await post(`/languages/${lang.id}/step`, { unit: s.unit, kind, state: 'done' });
      await refresh();
    });
  };
  const openWord = (term: string) => setLooked({ term, traditional: '', reading: '', meaning: '', level: '', wordId: null, source: '' });
  const ctx: AppContext = { state, lang, home, version, refresh, reload, go, draw, focus: setFocus, toast, run, reward, startStep, finishStep, openWord, addLanguage: () => setAdding(true) };
  return (
    <Context.Provider value={ctx}>
      {welcome ? (home ? <Welcome onDone={() => setWelcome(false)} /> : <div className="setup"><Waiting>Opening</Waiting></div>) : (
        <div className="shell" inert={!!focus || shop}>
          <nav className="rail" aria-label="Main">
            <select className="lang" aria-label="Language" value={lang.id} onChange={(e) => {
              if (e.target.value === 'add') return setAdding(true);
              const language = e.target.value;
              run(async () => (await put('/settings', { language }), await reload()));
            }}>
              {state.languages.map((l) => <option key={l.id} value={l.id}>{l.name.replace(/ \(.*/, '')}</option>)}
              <option value="add">Add a language</option>
            </select>
            <NavButton item={['today', 'Roadmap', 'today']} page={onPath ? 'today' : shown} go={go} main />
            <div className="extra">
              <h2><T>Extra practice</T></h2>
              {EXTRA.filter((n) => n[0] === 'draw' ? canDraw : n[0] === 'write' ? home?.writing : true).map((n) => <NavButton key={n[0]} item={n} page={onPath ? 'today' : shown} go={go} />)}
            </div>
            <div className="foot">
              {home && (
                <div className="purse" style={{ padding: '6px 8px', flexWrap: 'wrap', gap: '6px 14px' }}>
                  <span className={`row ${home.streak.today ? '' : 'off'}`} style={{ gap: 4, color: home.streak.today ? 'var(--written)' : undefined }} title={home.streak.today ? 'Days in a row' : 'Practise today to keep your streak'}><Icon name="flame" />{home.streak.days}</span>
                  <button onClick={() => setShop(true)} title="Spend coins"><span className="coin" />{home.wallet.coins}</button>
                </div>
              )}
              <UpdateReady />
              <LanguageSwitch />
              <NavButton item={['dictionary', 'Dictionary', 'dictionary']} page={shown} go={go} />
              <NavButton item={['settings', 'Settings', 'settings']} page={shown} go={go} />
            </div>
          </nav>
          <div className="stage" key={`${shown}-${drawing}-${lang.id}`}>
            {onPath && <button className="btn bare back" onClick={() => go('today')}><T>Back to the roadmap</T></button>}
            {!home && shown !== 'settings' ? <div className="page"><Waiting>Opening</Waiting></div> : { today: <Today />, cards: <Cards />, listen: <Listen />, draw: <Draw text={drawing} />, talk: <Talk />, write: <Write />, read: <Read />, dictionary: <Dictionary />, settings: <Settings /> }[shown]}
          </div>
        </div>
      )}
      {focus?.kind === 'cards' && <Study key={`cards-${focus.deck}`} deck={focus.deck} daily={focus.daily} />}
      {focus?.kind === 'lesson' && <Lesson key={focus.number} number={focus.number} />}
      {focus?.kind === 'checkpoint' && <Checkpoint key={focus.number} number={focus.number} />}
      {focus?.kind === 'lookalikes' && <Lookalikes />}
      {focus?.kind === 'grammar' && <Grammar key={focus.unit} unit={focus.unit} />}
      {focus?.kind === 'placement' && <Placement />}
      {looked && <Entry entry={looked} onClose={() => setLooked(null)} />}
      {shop && <Shop onClose={() => setShop(false)} />}
      {rewards.map((r) => <div key={r.id}>{r.big && <Burst count={60} y="35%" />}{r.coins > 0 && <div className="fly"><span className="coin" style={{ width: 30, height: 30 }} />+{r.coins}</div>}</div>)}
      <div className="toasts" role="status">{toasts.map((t) => <div key={t.id} className={`toast ${t.bad ? 'bad' : ''}`}>{t.text}</div>)}</div>
    </Context.Provider>
  );
}

function NavButton({ item: [id, name, icon], page, go, main }: { main?: boolean; item: [Page, string, IconName]; page: Page; go: (p: Page) => void }) {
  return <button className={`nav ${main ? 'main' : ''}`} aria-current={page === id ? 'page' : undefined} onClick={() => go(id)}><Icon name={icon} /><span><T>{name}</T></span></button>;
}
