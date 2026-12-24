import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { Language, Side } from '../core/types.ts';
import type { AppState, Home } from './api.ts';

export type Page = 'today' | 'cards' | 'talk' | 'read' | 'words' | 'settings';

/** Screens that take over the window until they are finished or closed. */
export type Focus =
  | { kind: 'cards'; deck?: number; daily?: boolean }
  | { kind: 'lesson'; number: number }
  | { kind: 'checkpoint'; number: number }
  | { kind: 'listen' }
  | { kind: 'placement' };

export interface AppContext {
  state: AppState;
  lang: Language;
  home: Home | null;
  /** Changes when words may have moved to another stage, so shown text is coloured again. */
  version: number;
  refresh: () => Promise<void>;
  reload: () => Promise<void>;
  go: (page: Page) => void;
  focus: (f: Focus | null) => void;
  toast: (text: string, bad?: boolean) => void;
  /** Runs an action and shows its error, if any. */
  run: <T>(action: () => Promise<T>) => Promise<T | undefined>;
  reward: (coins: number, big?: boolean) => void;
}

export const Context = createContext<AppContext>(null!);
export const useApp = () => useContext(Context);

const NATIVE = new Intl.DisplayNames(['en'], { type: 'language' });

export function sideName(lang: Language, side: Side): string {
  if (side === 'written') return ['zh', 'yue', 'ja'].includes(lang.code) ? 'Characters' : 'Written';
  if (side === 'reading') return lang.code === 'zh' ? 'Pinyin' : lang.code === 'ja' ? 'Kana' : 'Reading';
  if (side === 'meaning') return NATIVE.of(lang.nativeCode) ?? 'Meaning';
  return side === 'sound' ? 'Sound' : 'Picture';
}

export const STAGES = { unknown: 'New', learning: 'Just started', confident: 'Confident', known: 'Known' } as const;
export const STAGE_HUE = { unknown: 'var(--line)', learning: 'var(--reading)', confident: 'var(--sound)', known: 'var(--meaning)' } as const;

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

export function useStored<T>(key: string, initial: T): [T, (v: T) => void] {
  const [value, set] = useState<T>(() => JSON.parse(localStorage.getItem(key) ?? 'null') ?? initial);
  return [value, (v) => (localStorage.setItem(key, JSON.stringify(v)), set(v))];
}

/** Loads data when `deps` change. A slower earlier answer never replaces a newer one. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]): { data: T | null; error: string; again: () => void; set: (v: T) => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [n, bump] = useState(0);
  useEffect(() => {
    let live = true;
    setError('');
    load().then((d) => live && setData(d), (e) => live && setError(e.message));
    return () => void (live = false);
  }, [...deps, n]);
  return { data, error, again: useCallback(() => bump((x) => x + 1), []), set: setData };
}

export function useKeys(handler: (e: KeyboardEvent) => void): void {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).matches?.('input, textarea, select') || e.repeat) return;
      // Space and Enter keep their usual meaning on a button reached with Tab.
      if ((e.key === ' ' || e.key === 'Enter') && (e.target as HTMLElement).matches?.('button:focus-visible, a:focus-visible, .tok:focus-visible')) return;
      latest.current(e);
    };
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  }, []);
}
