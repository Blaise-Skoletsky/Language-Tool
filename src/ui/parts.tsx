import { pinyin } from '../shared/pinyin.ts';
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Expected, GlossEntry, Language, Side, Stage, Token, Verdict, Word } from '../core/types.ts';
import { get, post } from './api.ts';
import { STAGES, useApp, tag, glyphs } from './context.ts';
import { LanguageSwitch, Meaning, T } from './label.tsx';
import { Icon } from './icons.tsx';
import { clip, getReady, listenTo, pace, say, setPace, type Take, type VoiceKind } from './speech.ts';

// ---- Ring ------------------------------------------------------------------

const FILL: Record<Stage, number> = { unknown: 0, learning: 0.34, confident: 0.7, known: 1 };

/** One arc for each side of a word, filled as far as that side is learned. */
export function Ring({ parts, size = 34, width = 9, now }: { parts: { hue: string; fill: number }[]; size?: number; width?: number; now?: number }) {
  const r = 50 - width / 2;
  const step = (2 * Math.PI) / parts.length;
  const gap = parts.length > 1 ? (width * 1.45) / r : 0.0001;
  const at = (a: number) => `${50 + r * Math.sin(a)} ${50 - r * Math.cos(a)}`;
  return (
    <svg className="ring" width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      {parts.map((p, i) => {
        const [a, b] = [i * step + gap / 2, (i + 1) * step - gap / 2];
        const d = `M${at(a)}A${r} ${r} 0 ${b - a > Math.PI ? 1 : 0} 1 ${at(b)}`;
        return (
          <Fragment key={i}>
            <path className="bed" d={d} stroke={p.hue} strokeWidth={width} style={now === i ? { opacity: 0.45 } : undefined} />
            {p.fill > 0 && <path d={d} stroke={p.hue} strokeWidth={width} pathLength={1} strokeDasharray="1 2" strokeDashoffset={1 - p.fill} />}
          </Fragment>
        );
      })}
    </svg>
  );
}

export const hueOf = (side: Side) => `var(--${side})`;

export function WordRing({ word, size, now, width }: { word: Word; size?: number; now?: Side; width?: number }) {
  const parts = word.assumed
    ? word.sides.map((s) => ({ hue: hueOf(s.side), fill: 1 }))
    : word.sides.map((s) => ({ hue: hueOf(s.side), fill: FILL[s.stage] }));
  return <Ring parts={parts.length ? parts : [{ hue: 'var(--line)', fill: 0 }]} size={size} width={width} now={word.sides.findIndex((s) => s.side === now)} />;
}

// ---- Sound -----------------------------------------------------------------

const VOICE_NOTE: Partial<Record<VoiceKind, string>> = {
  computer: 'Computer voice, checked by the app',
  checking: 'Computer voice, being checked',
  unchecked: 'Computer voice. The app could not confirm it, so do not copy it closely',
  system: 'Your computer’s own voice, not checked',
  none: 'No recording found for this yet',
};

/** Plays a word: a person's recording if there is one, otherwise the checked computer voice. */
export function sayWord(word: Word, lang: { id: number; code: string }, rate = 1): Promise<VoiceKind> {
  return say(word.term, lang, { word: word.kind === 'word', reading: word.reading, url: word.audio?.url, rate });
}

export function VoiceNote({ kind }: { kind: VoiceKind | null }) {
  if (!kind || !VOICE_NOTE[kind]) return null;
  return <span className={kind === 'computer' ? 'voice' : 'voice warn'}>{VOICE_NOTE[kind]}</span>;
}

export function SoundButton({ onPlay, label = 'Hear it', slow }: { onPlay: (rate: number) => Promise<unknown>; label?: string; slow?: boolean }) {
  const [busy, setBusy] = useState(false);
  const live = useRef(true);
  useEffect(() => () => void (live.current = false), []);
  return (
    <button className="btn icon-btn" aria-label={label} title={label} onClick={(e) => {
      e.stopPropagation();
      setBusy(true);
      onPlay(slow ? 0.7 : 1).finally(() => live.current && setBusy(false));
    }}>
      {busy ? <span className="spin" style={{ width: 18, height: 18 }} /> : <Icon name={slow ? 'slow' : 'sound'} />}
    </button>
  );
}

const PACES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

/** How fast sentences are read aloud. It changes the one being played too. */
export function Pace() {
  const [value, set] = useState(pace.value);
  return (
    <select aria-label="Speed" title="Speed" value={value} style={{ width: 88 }} onChange={(e) => (set(Number(e.target.value)), setPace(Number(e.target.value)))}>
      {PACES.map((p) => <option key={p} value={p}>{p}x</option>)}
    </select>
  );
}

// ---- Microphone ------------------------------------------------------------

export function MicButton({ onHeard, lang, small, disabled, control, expect }: {
  onHeard: (text: string, fits: boolean) => void;
  /** Where the words come from that a single word is compared with. */
  expect?: string;
  lang: string;
  small?: boolean;
  disabled?: boolean;
  /** Receives a function that starts or stops recording, for a keyboard shortcut. */
  control?: { current: (() => void) | null };
}) {
  const { toast } = useApp();
  const [mode, setMode] = useState<'idle' | 'live' | 'thinking'>('idle');
  const take = useRef<Pick<Take, 'stop'> | null>(null);
  const expected = useRef<Promise<Expected> | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      take.current?.stop();
    };
  }, []);

  /** Gets the words to compare with before they are needed, because weighing them takes a moment. */
  function prepare() {
    expected.current = expect ? get<Expected>(expect) : null;
    (expected.current ?? Promise.resolve(undefined)).then((e) => alive.current && getReady(lang, e), () => (expected.current = null));
  }
  useEffect(prepare, [expect, lang]);

  async function press() {
    if (mode === 'live') return take.current?.stop();
    if (mode === 'thinking') return;
    setMode('live');
    if (expect && !expected.current) prepare();
    let t: Awaited<ReturnType<typeof listenTo>>;
    try {
      t = await listenTo((level) => button.current?.style.setProperty('--level', String(level)), lang, expected.current);
    } catch {
      setMode('idle');
      return toast('No microphone is available. Plug one in, and in Windows Settings under Privacy, Microphone, allow desktop apps to use it.', true);
    }
    take.current = t;
    if (!alive.current) return t.stop();
    const answer = await t.done;
    if (!alive.current) return;
    if (!answer) {
      setMode('idle');
      return toast('Nothing was heard. Press the microphone and speak.', true);
    }
    setMode('thinking');
    try {
      const { text, fits } = await answer.heard;
      if (!alive.current) return;
      if (!fits) prepare(); // Another try is compared with other words.
      if (text || fits) onHeard(text, fits);
      else toast('No words were heard. Try again, a little closer to the microphone.', true);
    } catch {
      toast('Speech recognition is not ready. It needs the internet once, to download. You can do that in Settings.', true);
    } finally {
      if (alive.current) setMode('idle');
    }
  }
  if (control) control.current = press;
  const label = mode === 'live' ? 'Stop recording' : mode === 'thinking' ? 'Working out what you said' : 'Speak';
  return (
    <button ref={button} className={`mic ${small ? 'small' : ''} ${mode === 'live' ? 'live' : ''}`} onClick={press} disabled={disabled || mode === 'thinking'} aria-label={label} title={label}>
      {mode === 'thinking' ? <span className="spin" /> : <Icon name="mic" />}
    </button>
  );
}

export interface Answer {
  verdict: Verdict;
  heard: string;
  note: string;
  /** The id of the word that the answer belongs to, when it is one the learner mixes up with this one. */
  other?: number;
}

// ---- Text ------------------------------------------------------------------

// Requests for the words of a text are gathered for a moment and sent as one.
let queue: { text: string; done: (t: Token[]) => void }[] = [];
function tokensOf(langId: number, text: string): Promise<Token[]> {
  return new Promise((done) => {
    queue.push({ text, done });
    if (queue.length > 1) return;
    setTimeout(async () => {
      const batch = queue;
      queue = [];
      const out = await post<Token[][]>(`/languages/${langId}/tokens`, { texts: batch.map((b) => b.text) }).catch(() => []);
      batch.forEach((b, i) => b.done(out[i] ?? [{ text: b.text, word: false, wordId: null, stage: null, gloss: null }]));
    }, 10);
  });
}

/** Text in the language being learned. A click on a word shows its meaning, with a button to hear it. */
export function Text({ text, tokens: given, marks, ruby, onOpen }: {
  text: string;
  tokens?: Token[];
  marks?: boolean;
  /** Shows pinyin over words: only the ones not known yet, or all. */
  ruby?: 'new' | 'all' | null;
  onOpen?: (t: Token) => void;
}) {
  const { lang, version } = useApp();
  const [loaded, setLoaded] = useState<Token[] | null>(null);
  const [open, setOpen] = useState<{ token: Token; index: number; at: DOMRect } | null>(null);
  useEffect(() => {
    if (given) return;
    let live = true;
    tokensOf(lang.id, text).then((t) => live && setLoaded(t));
    return () => void (live = false);
  }, [text, given, lang.id, version]);
  const tokens = given ?? loaded;
  if (!tokens) return <span className="text" lang={tag(lang)}>{glyphs(lang, text)}</span>;
  const show = (token: Token, index: number, el: HTMLElement) => {
    setOpen({ token, index, at: el.getBoundingClientRect() });
    onOpen?.(token);
  };
  const surface = surfaces(tokens, lang);
  const readings = ruby && lang.code === 'zh' ? tokenReadings(tokens) : null;
  return (
    <span className={`text ${marks ? 'marks' : ''}`} lang={tag(lang)}>
      {tokens.map((t, i) => {
        if (!t.word) return <Fragment key={i}>{surface[i]}</Fragment>;
        const fresh = !t.stage || t.stage === 'unknown';
        const above = readings && (ruby === 'all' || fresh || t.stage === 'learning') ? readings[i] : '';
        return (
          <span key={i} role="button" tabIndex={0} className={`tok ${fresh ? 'new' : t.stage} ${open?.index === i ? 'open' : ''}`}
            onClick={(e) => (e.stopPropagation(), show(t, i, e.currentTarget))}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' && e.key !== ' ') return;
              e.preventDefault();
              e.stopPropagation();
              show(t, i, e.currentTarget);
            }}>
            {above ? <ruby>{surface[i]}<rt>{above}</rt></ruby> : surface[i]}
          </span>
        );
      })}
      {open && <WordPopup token={open.token} at={open.at} sentence={text} onClose={() => setOpen(null)} />}
    </span>
  );
}

/** The words in the chosen characters. The whole text is converted at once, because 发 is 發 or 髮 depending on its neighbours. */
function surfaces(tokens: Token[], lang: Language): string[] {
  const whole = tokens.map((t) => t.text).join('');
  const out = [...glyphs(lang, whole)];
  if (out.length !== [...whole].length) return tokens.map((t) => t.text);
  let at = 0;
  return tokens.map((t) => out.slice(at, (at += [...t.text].length)).join(''));
}

/** Pinyin for each token, read from the whole sentence so that characters with two readings come out right. */
function tokenReadings(tokens: Token[]): string[] {
  const all = pinyin(tokens.map((t) => t.text).join(''), { type: 'array' });
  let at = 0;
  return tokens.map((t) => {
    const n = [...t.text].length;
    const own = all.slice(at, at + n);
    at += n;
    return t.gloss?.reading || (t.word ? own.join('') : '');
  });
}

function WordPopup({ token, at, sentence, onClose }: { token: Token; at: DOMRect; sentence: string; onClose: () => void }) {
  const { lang, run, toast, refresh, openWord } = useApp();
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<CSSProperties>({ visibility: 'hidden' });
  const [word, setWord] = useState<Word | null>(null);
  const [entry, setEntry] = useState<GlossEntry | null>(token.gloss);
  const [looking, setLooking] = useState(true);
  const [asking, setAsking] = useState(false);
  const [voice, setVoice] = useState<VoiceKind | null>(null);
  const term = token.gloss?.base || token.text;

  const explain = async () => {
    setAsking(true);
    const e = await run(() => post<GlossEntry>(`/languages/${lang.id}/lookup`, { surface: token.text, sentence }));
    if (e) setEntry(e);
    setAsking(false);
  };
  useEffect(() => {
    get<{ word: Word | null; listed: GlossEntry | null }>(`/languages/${lang.id}/word?term=${encodeURIComponent(term)}`).then((r) => {
      setWord(r.word);
      setEntry((e) => e ?? r.listed);
      setLooking(false);
      // Only an unknown word costs a question to the AI.
      if (!r.word?.meaning && !r.listed && !token.gloss) explain();
    }, () => setLooking(false));
  }, []);
  useLayoutEffect(() => {
    const h = box.current!.offsetHeight;
    const left = Math.max(12, Math.min(window.innerWidth - 342, at.left + at.width / 2 - 165));
    const below = at.bottom + 8 + h < window.innerHeight;
    setPlace({ left, top: below ? at.bottom + 8 : Math.max(12, at.top - h - 8) });
  }, [word, entry, looking, asking]);
  useEffect(() => {
    const out = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) {
        if (e instanceof KeyboardEvent) e.stopImmediatePropagation();
        onClose();
      }
    };
    document.addEventListener('pointerdown', out);
    window.addEventListener('keydown', out, true);
    window.addEventListener('scroll', out, true);
    return () => {
      document.removeEventListener('pointerdown', out);
      window.removeEventListener('keydown', out, true);
      window.removeEventListener('scroll', out, true);
    };
  }, []);

  const shown = word ? { term: word.term, reading: word.reading, meaning: word.meaning } : { term: entry?.base || token.text, reading: entry?.reading ?? '', meaning: '' };
  const here = entry?.meaning && entry.meaning !== shown.meaning ? entry.meaning : '';
  const play = (rate: number) => (word ? sayWord(word, lang, rate) : say(shown.term, lang, { word: true, reading: shown.reading, rate })).then(setVoice);
  const add = (known: boolean) => run(async () => {
    const { ids } = await post<{ ids: number[] }>(`/languages/${lang.id}/words`, {
      words: [{ term: entry?.base || token.text, reading: entry?.reading, meaning: entry?.meaning, example: known ? '' : sentence.length < 200 ? sentence : '' }], byKey: true, known, deck: known ? undefined : 'Saved words',
    });
    if (word && known) await post('/words/bulk', { ids, action: 'known' });
    toast(known ? 'Marked as known.' : 'Saved to your cards. An example is on its way.');
    await refresh();
    onClose();
  });
  // Outside the card, whose turning animation would otherwise move the popup with it.
  return createPortal(
    <div className="pop" ref={box} style={place} role="dialog" aria-label={token.text} lang="en" onClick={(e) => e.stopPropagation()}>
      <div className="panel stack">
        <div className="row wide between">
          <div>
            <div className="term" lang={tag(lang)}>{glyphs(lang, shown.term)}</div>
            {shown.reading && <div style={{ color: 'var(--reading)' }}>{shown.reading}</div>}
          </div>
          <div className="row" style={{ gap: 6 }}>
            <SoundButton onPlay={play} />
            <SoundButton onPlay={play} slow label="Hear it slowly" />
          </div>
        </div>
        {shown.meaning && <p style={{ fontSize: 18 }}><Meaning word={word ?? shown} /></p>}
        {here && <p style={shown.meaning ? undefined : { fontSize: 18 }}>{shown.meaning ? <span className="soft">Here: </span> : null}{here}</p>}
        {(looking || asking) && !shown.meaning && !here && <span className="row soft"><span className="spin" /> Looking it up</span>}
        {!looking && !asking && !shown.meaning && !here && <button className="btn" onClick={explain}><T>Look it up with AI</T></button>}
        {word?.notes && <p className="small soft">{word.notes}</p>}
        <VoiceNote kind={voice} />
        <div className="row wide wrap" style={{ gap: 8 }}>
          {word ? (
            <span className="row small" style={{ gap: 8 }}><WordRing word={word} size={26} width={12} /> <T>{STAGES[word.stage]}</T>{word.claimed ? <>, <T>you said so</T></> : word.assumed ? ', from your level' : ''}</span>
          ) : (
            entry && <button className="btn main" onClick={() => add(false)}><T>Save as card</T></button>
          )}
          {word?.claimed && <button className="btn bare" onClick={() => run(async () => (await post('/words/bulk', { ids: [word.id], action: 'unsure' }), await refresh(), onClose()))}><T>Ask me again</T></button>}
          {(!word || (word.stage !== 'known' && !word.assumed)) && <button className="btn bare" onClick={() => add(true)}><T>I know this</T></button>}
          {(shown.meaning && !here && !asking) && <button className="btn bare" onClick={explain}><T>Explain it here</T></button>}
          {asking && shown.meaning && <span className="spin" />}
          <button className="btn bare" onClick={() => (onClose(), openWord(shown.term))}><T>Dictionary</T></button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Stops questions about a word. It comes back by itself if the learner keeps missing it. */
export function KnowWord({ word, onKnown }: { word: Word; onKnown: () => void }) {
  const { lang, run, toast } = useApp();
  const known = () => run(async () => {
    await post('/words/bulk', { ids: [word.id], action: 'known' });
    toast(`You won’t be asked about ${glyphs(lang, word.term)} any more. It comes back only if you keep missing it.`);
    onKnown();
  });
  return word.kind === 'word' && <button className="btn bare" onClick={known}><T>I know this word</T></button>;
}

// ---- Pictures --------------------------------------------------------------

export function Picture({ word }: { word: Word }) {
  if (word.picture) return <img className="photo" src={word.picture.url} alt="Picture for this word" title={credit(word.picture)} />;
  if (word.emoji) return <div className="emoji" role="img" aria-label="Picture for this word">{word.emoji}</div>;
  return null;
}

export const credit = (m: { author: string; license: string }) => [m.author, m.license].filter(Boolean).join(', ');

// ---- Rewards ---------------------------------------------------------------

const HUES = ['var(--written)', 'var(--reading)', 'var(--meaning)', 'var(--sound)', 'var(--picture)'];

export function Burst({ count = 34, x = '50%', y = '45%' }: { count?: number; x?: string; y?: string }) {
  const [bits] = useState(() => Array.from({ length: count }, (_, i) => {
    const a = Math.random() * Math.PI * 2;
    const d = 110 + Math.random() * 260;
    return { '--x': x, '--y': y, '--dx': `${Math.cos(a) * d}px`, '--dy': `${Math.sin(a) * d + 130}px`, '--r': `${Math.random() * 720 - 360}deg`, '--c': HUES[i % 5], '--t': `${0.8 + Math.random() * 0.7}s` } as CSSProperties;
  }));
  return <div className="burst" aria-hidden="true">{bits.map((style, i) => <i key={i} style={style} />)}</div>;
}

// ---- Layout ----------------------------------------------------------------

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('input, textarea, button.main')?.focus();
    // Heard from anywhere, because a click on plain text takes the focus out of the dialog.
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || [...document.querySelectorAll('.dialog')].at(-1) !== ref.current) return;
      e.stopImmediatePropagation();
      close.current();
    };
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, []);
  return (
    <div className="scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="dialog" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="row between">
          <h2>{title}</h2>
          <button className="btn icon-btn" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
        </div>
        {children}
      </section>
    </div>
  );
}

export function FocusScreen({ progress, tools, children, onClose }: { progress?: number; tools?: ReactNode; children: ReactNode; onClose: () => void }) {
  return (
    <section className="focus">
      <header>
        <button className="btn icon-btn" aria-label="Close" title="Close" onClick={onClose}><Icon name="close" /></button>
        {progress === undefined ? <span className="grow" /> : <div className="bar" role="progressbar" aria-valuenow={Math.round(progress * 100)}><i style={{ width: `${progress * 100}%` }} /></div>}
        {tools}
        <LanguageSwitch />
      </header>
      <main>{children}</main>
    </section>
  );
}

/** An exercise that is a page of its own, next to the menu. */
export function Practice({ progress, tools, children }: { progress: number; tools?: ReactNode; children: ReactNode }) {
  return (
    <section className="practice">
      <header>
        <div className="bar" role="progressbar" aria-valuenow={Math.round(progress * 100)}><i style={{ width: `${progress * 100}%` }} /></div>
        {tools}
      </header>
      <div className="exercise">{children}</div>
    </section>
  );
}

export const Waiting = ({ children }: { children: ReactNode }) => <p className="row soft"><span className="spin" /> {children}</p>;

/** Prepares sounds ahead of time so that they play at once. */
export function warm(words: Word[], lang: { id: number; code: string }): void {
  for (const w of words) if (!w.audio) clip(w.term, lang, { word: w.kind === 'word', reading: w.reading }).catch(() => {});
}
