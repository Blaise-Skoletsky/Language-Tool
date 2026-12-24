import { useCallback, useEffect, useRef, useState } from 'react';
import type { StepKind } from '../core/lessons.ts';
import type { Topic } from '../shared/topics.ts';
import type { DictEntry, Language, StudyCard } from '../core/types.ts';
import { get, post, put, type AppState, type Home } from './api.ts';
import { Context, type AppContext, type Focus, type Page } from './context.ts';
import { Icon, type IconName } from './icons.tsx';
import { Burst, Waiting } from './parts.tsx';
import { Scene } from './scene.tsx';
import { chime, clip, effects, speech, speechReady, stopSound } from './speech.ts';
import { Cards } from './pages/cards.tsx';
import { Dictionary, Entry } from './pages/dictionary.tsx';
import { Draw } from './pages/draw.tsx';
import { Grammar } from './pages/grammar.tsx';
import { Checkpoint, Lesson } from './pages/lesson.tsx';
import { Listen } from './pages/listen.tsx';
import { Read } from './pages/read.tsx';
import { Settings, Shop } from './pages/settings.tsx';
import { PickLanguage, Placement, Welcome } from './pages/setup.tsx';
import { Study } from './pages/study.tsx';
import { Talk } from './pages/talk.tsx';
import { Today } from './pages/today.tsx';

const NAV: [Page, string, IconName][] = [['today', 'Today', 'today'], ['cards', 'Cards', 'cards'], ['talk', 'Talk', 'talk'], ['read', 'Read', 'read'], ['dictionary', 'Dictionary', 'dictionary']];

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
  const [focus, setFocus] = useState<Focus | null>(null);
  const [adding, setAdding] = useState(false);
  const [welcome, setWelcome] = useState(false);
  const [shop, setShop] = useState(false);
  const [place, setPlace] = useState<{ unit: number; topic: Topic | null }>({ unit: 1, topic: null });
  const [looked, setLooked] = useState<DictEntry | null>(null);
  const step = useRef<{ unit: number; kind: StepKind } | null>(null);
  const [fatal, setFatal] = useState('');
  const [toasts, setToasts] = useState<{ id: number; text: string; bad?: boolean }[]>([]);
  const [rewards, setRewards] = useState<Reward[]>([]);
  const ids = useRef(0);
  const greeted = useRef(new Set<number>());

  const lang = state?.languages.find((l) => String(l.id) === state.settings.language) ?? state?.languages[0];
  const langId = lang?.id;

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

  // Whenever nothing else is open, the next lesson, texts, sentences and voices are made ready.
  const idle = !!langId && !welcome && !adding && !focus;
  useEffect(() => {
    if (!idle) return;
    let live = true;
    const t = setTimeout(async () => {
      await post(`/languages/${langId}/prepare`).catch(() => {});
      if (!live || !lang || !speechReady(lang.code)) return;
      const texts = await get<string[]>(`/languages/${langId}/ahead`).catch(() => []);
      if (live) texts.forEach((text) => clip(text, lang).catch(() => {}));
    }, 1500);
    return () => {
      live = false;
      clearTimeout(t);
    };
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

  const go = (p: Page) => (stopSound(), setPage(p));
  const startStep = (unit: number, kind: StepKind) => {
    step.current = { unit, kind };
    if (kind === 'listen' || kind === 'draw') setFocus({ kind });
    else if (kind === 'grammar') setFocus({ kind, unit });
    else go(kind);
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
  const ctx: AppContext = { state, lang, home, version, refresh, reload, go, focus: setFocus, toast, run, reward, startStep, finishStep, openWord, addLanguage: () => setAdding(true), place, showPlace: (unit, topic) => setPlace((p) => (p.unit === unit && p.topic === topic ? p : { unit, topic })) };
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
            {NAV.slice(0, 2).map((n) => <NavButton key={n[0]} item={n} page={page} go={go} />)}
            <button className="nav" onClick={() => setFocus({ kind: 'listen' })}><Icon name="listen" /><span>Listen</span></button>
            {['zh', 'yue'].includes(lang.code) && <button className="nav" onClick={() => setFocus({ kind: 'draw' })}><Icon name="draw" /><span>Draw</span></button>}
            {NAV.slice(2).map((n) => <NavButton key={n[0]} item={n} page={page} go={go} />)}
            <div className="foot">
              {home && (
                <div className="purse" style={{ padding: '6px 8px', flexWrap: 'wrap', gap: '6px 14px' }}>
                  <span className={`row ${home.streak.today ? '' : 'off'}`} style={{ gap: 4, color: home.streak.today ? 'var(--written)' : undefined }} title={home.streak.today ? 'Days in a row' : 'Practise today to keep your streak'}><Icon name="flame" />{home.streak.days}</span>
                  <button onClick={() => setShop(true)} title="Spend coins"><span className="coin" />{home.wallet.coins}</button>
                </div>
              )}
              <NavButton item={['settings', 'Settings', 'settings']} page={page} go={go} />
            </div>
          </nav>
          <div className="forest">
            <Scene key={place.unit} {...place} quiet={page !== 'today'} />
            <div className="stage" key={`${page}-${lang.id}`}>
              {!home && page !== 'settings' ? <div className="page"><Waiting>Opening</Waiting></div> : { today: <Today />, cards: <Cards />, talk: <Talk />, read: <Read />, dictionary: <Dictionary />, settings: <Settings /> }[page]}
            </div>
          </div>
        </div>
      )}
      {focus?.kind === 'cards' && <Study key={`cards-${focus.deck}`} deck={focus.deck} daily={focus.daily} />}
      {focus?.kind === 'lesson' && <Lesson key={focus.number} number={focus.number} />}
      {focus?.kind === 'checkpoint' && <Checkpoint key={focus.number} number={focus.number} />}
      {focus?.kind === 'listen' && <Listen />}
      {focus?.kind === 'grammar' && <Grammar key={focus.unit} unit={focus.unit} />}
      {focus?.kind === 'draw' && <Draw key={focus.text} text={focus.text} />}
      {focus?.kind === 'placement' && <Placement />}
      {looked && <Entry entry={looked} onClose={() => setLooked(null)} />}
      {shop && <Shop onClose={() => setShop(false)} />}
      {rewards.map((r) => <div key={r.id}>{r.big && <Burst count={60} y="35%" />}{r.coins > 0 && <div className="fly"><span className="coin" style={{ width: 30, height: 30 }} />+{r.coins}</div>}</div>)}
      <div className="toasts" role="status">{toasts.map((t) => <div key={t.id} className={`toast ${t.bad ? 'bad' : ''}`}>{t.text}</div>)}</div>
    </Context.Provider>
  );
}

function NavButton({ item: [id, name, icon], page, go }: { item: [Page, string, IconName]; page: Page; go: (p: Page) => void }) {
  return <button className="nav" aria-current={page === id ? 'page' : undefined} onClick={() => go(id)}><Icon name={icon} /><span>{name}</span></button>;
}
