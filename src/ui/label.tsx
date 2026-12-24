import { useState, type MouseEvent } from 'react';
import { put } from './api.ts';
import { glyphs, tag, useApp } from './context.ts';

// The app's own text. It is written in English in the code, and shows in the
// language being learned once the learner knows its words.

type Mode = 'off' | 'words' | 'all';

export function useLabels() {
  const { lang, home, state } = useApp();
  const set = state.settings.immersion;
  const mode: Mode = set === '0' ? 'off' : set === '2' ? 'all' : 'words';
  const find = (english: string, n?: number | string) => {
    const l = home?.labels[english];
    const fill = (s: string) => (n === undefined ? s : s.replace('{n}', typeof n === 'number' ? n.toLocaleString('en') : n));
    if (!l || l[0] === english) return { own: fill(english), target: '', reading: '', ready: false };
    return { own: fill(english), target: glyphs(lang, fill(l[0])), reading: fill(l[1]), ready: mode === 'all' || (mode === 'words' && l[2]) };
  };
  return { mode, find };
}

/** For titles, hints in empty fields and other places that hold only text. */
export function useT() {
  const { find } = useLabels();
  return (english: string, n?: number | string) => {
    const l = find(english, n);
    return l.ready ? l.target : l.own;
  };
}

/** Turns one label over. Inside a button a plain click belongs to the button, so there it takes the right mouse button. */
function useFlip() {
  const [flipped, set] = useState(false);
  const flip = (e: MouseEvent) => (e.preventDefault(), e.stopPropagation(), set(!flipped));
  return {
    flipped,
    handlers: {
      onContextMenu: flip,
      onClick: (e: MouseEvent) => {
        if (!(e.currentTarget as HTMLElement).closest('button, a, label, summary, select')) flip(e);
      },
    },
  };
}

/** A label of the app. `n` takes the place of {n}. */
export function T({ children, n }: { children: string; n?: number | string }) {
  const { lang } = useApp();
  const { find } = useLabels();
  const { flipped, handlers } = useFlip();
  const l = find(children, n);
  if (!l.ready) return <>{l.own}</>;
  if (flipped) return <span className="t" title={l.target} {...handlers}>{l.own}</span>;
  return <span className="t" lang={tag(lang)} title={[l.reading, l.own].filter(Boolean).join('\n')} {...handlers}>{l.target}</span>;
}

/** One press puts the whole app back in the learner's own language, and the next one returns to the other. */
export function LanguageSwitch() {
  const { lang, state, home, run, reload } = useApp();
  const { mode } = useLabels();
  if (!home || !Object.keys(home.labels).length) return null;
  const off = mode === 'off';
  const name = lang.name.replace(/ \(.*/, '');
  const change = () => run(async () => {
    // Remembers whether everything had been switched on.
    if (!off) localStorage.setItem('immersion', state.settings.immersion);
    await put('/settings', { immersion: off ? localStorage.getItem('immersion') ?? '' : '0' });
    await reload();
  });
  return (
    <button className="switch" onClick={change} aria-pressed={!off} title={off ? `Show what you know in ${name}` : `Show the whole app in ${lang.native}`}>
      <span className={off ? 'on' : ''}>{lang.nativeCode.toUpperCase()}</span><span className={off ? '' : 'on'}>{lang.code === 'zh' || lang.code === 'yue' ? '中' : lang.code.toUpperCase()}</span>
    </button>
  );
}

/** A prompt of an exercise. It is in the language being learned from the start, with a translation until the learner can read it. */
export function Cue({ children }: { children: string }) {
  const { lang } = useApp();
  const { find, mode } = useLabels();
  const { flipped, handlers } = useFlip();
  const l = find(children);
  if (!l.target || mode === 'off') return <>{l.own}</>;
  return (
    <span className="phrase t" title={[l.reading, l.own].filter(Boolean).join('\n')} {...handlers}>
      {flipped ? <span>{l.own}</span> : <span lang={tag(lang)}>{l.target}</span>}
      {!l.ready && !flipped && <small>{l.own}</small>}
    </span>
  );
}

/** What a word means: in its own language once the learner is far enough, and in theirs after a click. */
export function Meaning({ word }: { word: { meaning: string; definition?: string } }) {
  const { lang } = useApp();
  const { mode } = useLabels();
  const { flipped, handlers } = useFlip();
  if (!word.definition || mode === 'off') return <>{word.meaning}</>;
  return <span className="t" lang={flipped ? undefined : tag(lang)} title={flipped ? word.definition : word.meaning} {...handlers}>{flipped ? word.meaning : glyphs(lang, word.definition)}</span>;
}
