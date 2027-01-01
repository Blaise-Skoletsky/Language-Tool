import { useEffect, useRef, useState } from 'react';
import type { Word } from '../core/types.ts';
import { post } from './api.ts';
import { sideName, tag, useApp, useStored } from './context.ts';
import { T } from './label.tsx';
import { MicButton, type Answer } from './parts.tsx';
import { chime } from './speech.ts';

export type Part = 'word' | 'meaning';
type Reply = Answer & { passed: boolean; typed?: boolean };
export type Said = Partial<Record<Part, Reply>>;

/** Asks for each spoken part of a card and says whether it was right. */
export function SayIt({ word, parts, said, onSaid, control }: {
  word: Word;
  parts: Part[];
  said: Said;
  onSaid: (part: Part, a: Reply) => void;
  control?: { current: (() => void) | null };
}) {
  const { lang, run } = useApp();
  const [judging, setJudging] = useState<Part | null>(null);
  const [typing, setTyping] = useStored('type-answers', false);
  const [typed, setTyped] = useState('');
  const mics = { word: useRef<(() => void) | null>(null), meaning: useRef<(() => void) | null>(null) };
  const current = parts.find((p) => !said[p]?.passed) ?? null;
  if (control) control.current = () => current && mics[current].current?.();

  async function heard(part: Part, text: string, keys = false, fits = false) {
    const a = await run(() => post<Answer>(`/words/${word.id}/check`, { side: part, heard: text, typed: keys, fits }));
    if (!a) return;
    chime(a.verdict === 'correct' ? 'right' : 'wrong');
    onSaid(part, { ...a, typed: keys, passed: a.verdict === 'correct' });
  }
  /** The answer was right after all, so it was no mix-up. */
  const overrule = (part: Part) => said[part]?.other && post(`/words/${word.id}/mixup`, { undo: said[part]!.other }).catch(() => {});
  async function judge(part: Part) {
    setJudging(part);
    const j = await run(() => post<{ correct: boolean; note: string }>(`/words/${word.id}/judge`, { side: part, heard: said[part]!.heard }));
    if (j?.correct) overrule(part);
    if (j) onSaid(part, { ...said[part]!, verdict: j.correct ? 'correct' : 'wrong', note: j.note, passed: j.correct });
    setJudging(null);
  }
  return (
    <>
    <div className="asks">
      {parts.map((part) => {
        const a = said[part];
        const code = part === 'word' ? lang.code : lang.nativeCode;
        return (
          <div key={part} className={`ask ${a ? (a.passed ? 'correct' : 'wrong') : part === current ? 'now' : ''}`}>
            <MicButton small={parts.length > 1} lang={code} expect={word.kind === 'word' ? `/words/${word.id}/expect?side=${part}` : undefined} onHeard={(t, fits) => heard(part, t, false, fits)} control={mics[part]} disabled={judging === part} />
            <div aria-live="polite">
              <div style={{ fontWeight: 600 }}>
                {!a && (part === 'word' ? `Say it in ${lang.name.replace(/ \(.*/, '')}` : `Say what it means in ${sideName(lang, 'meaning')}`)}
                {a && (a.passed ? <T>Correct</T> : a.verdict === 'close' ? 'Close' : <T>Not quite</T>)}
              </div>
              {a && <div className="small soft">{a.typed ? 'You typed' : 'Heard'}: <span lang={code}>{a.heard || 'nothing'}</span></div>}
              {a?.note && <div className="small" style={{ maxWidth: 250 }}>{a.note}</div>}
              {a && !a.passed && (
                <div className="row" style={{ gap: 14 }}>
                  <button className="btn bare" onClick={() => judge(part)} disabled={judging === part}>{judging === part ? 'Checking' : 'Ask AI'}</button>
                  <button className="btn bare" onClick={() => (overrule(part), onSaid(part, { ...a, passed: true, note: 'You marked this as right.' }))}><T>I was right</T></button>
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
    {typing && current && (
      <form className="type" onSubmit={(e) => (e.preventDefault(), typed.trim() && heard(current, typed, true), setTyped(''))}>
        <input type="text" autoFocus key={current} value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Your answer" lang={current === 'word' ? tag(lang) : lang.nativeCode}
          placeholder={current === 'meaning' ? `The meaning, in ${sideName(lang, 'meaning')}` : lang.code === 'zh' ? 'Pinyin or characters. Accents are optional' : 'Accents are optional'} />
        <button className="btn main" disabled={!typed.trim()}><T>Check</T></button>
      </form>
    )}
    {current && <button className="btn bare" onClick={() => setTyping(!typing)}><T>{typing ? 'Hide the keyboard answer' : 'Type instead'}</T></button>}
    </>
  );
}

/** Clears earlier answers when the card changes. */
export function useSaid(key: unknown): [Said, (part: Part, a: Reply) => void] {
  const [state, set] = useState<{ key: unknown; said: Said }>({ key, said: {} });
  useEffect(() => set({ key, said: {} }), [key]);
  return [state.key === key ? state.said : {}, (part, a) => set((s) => ({ key, said: { ...(s.key === key ? s.said : {}), [part]: a } }))];
}
