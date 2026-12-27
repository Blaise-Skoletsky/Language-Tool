import { useEffect, useRef, useState } from 'react';
import type { Writing } from '../../core/types.ts';
import { del, get, post } from '../api.ts';
import { glyphs, tag, useApp, useLoad } from '../context.ts';
import { Icon } from '../icons.tsx';
import { T, useT } from '../label.tsx';
import { SoundButton, Text, Waiting } from '../parts.tsx';
import { chime, say } from '../speech.ts';

interface Shelf {
  open: boolean;
  goal: number;
  next: Writing[];
  done: Writing[];
}

/** A rough count, only to show the learner how far along they are. */
const sentencesIn = (text: string) => text.split(/[.!?。！？\n]+/).filter((s) => /\p{L}/u.test(s)).length;

export function Write() {
  const { lang, run, refresh, reward, finishStep } = useApp();
  const t = useT();
  const { data, error, set } = useLoad(() => get<Shelf>(`/languages/${lang.id}/writing`), [lang.id]);
  const [typed, setTyped] = useState('');
  const [help, setHelp] = useState(false);
  const [busy, setBusy] = useState<'ask' | 'check' | null>(null);
  const [answered, setAnswered] = useState<Writing | null>(null);
  const [shown, setShown] = useState<number | null>(null);
  const page = useRef<HTMLDivElement>(null);
  const current = data?.next[0];
  // What was typed is kept until it is checked, also when the app is closed.
  const draft = current && `writing-${lang.id}-${current.id}`;
  useEffect(() => {
    if (draft) setTyped(localStorage.getItem(draft) ?? '');
    setHelp(false);
  }, [draft]);
  const type = (text: string) => (setTyped(text), draft && localStorage.setItem(draft, text));

  async function more() {
    setBusy('ask');
    const s = await run(() => post<Shelf>(`/languages/${lang.id}/writing`));
    if (s) set(s);
    setBusy(null);
  }
  async function check() {
    if (!current || !typed.trim() || busy) return;
    setBusy('check');
    const out = await run(() => post<{ writing: Writing; coins: number }>(`/writing/${current.id}`, { answer: typed }));
    setBusy(null);
    if (!out) return;
    localStorage.removeItem(draft!);
    setAnswered(out.writing);
    set({ ...data!, next: data!.next.slice(1), done: [out.writing, ...data!.done] });
    chime(out.writing.feedback!.fits ? 'right' : 'wrong');
    if (out.coins) reward(out.coins);
    finishStep('write');
    refresh();
    page.current?.parentElement?.scrollTo({ top: 0 });
  }
  const improved = (w: Writing) => {
    setAnswered((a) => (a?.id === w.id ? w : a));
    set((d) => d && { ...d, done: d.done.map((x) => (x.id === w.id ? w : x)) });
  };
  const skip = () => run(async () => {
    await del(`/writing/${current!.id}`);
    localStorage.removeItem(draft!);
    set({ ...data!, next: data!.next.slice(1) });
  });

  return (
    <div className="page" ref={page}>
      {error && <p className="error">{error}</p>}
      {!data && !error && <Waiting>Opening</Waiting>}
      {answered ? (
        <section className="stack">
          <Question of={answered} />
          <Feedback key={answered.id} of={answered} fresh onBetter={improved} />
          <button className="btn main big" onClick={() => setAnswered(null)}><T>Next question</T></button>
        </section>
      ) : data && (current ? (
        <section className="stack">
          <Question of={current} />
          <div className="row wrap" style={{ gap: 6 }}>
            <SoundButton onPlay={(rate) => say(current.question, lang, { rate })} />
            <button className="btn bare" onClick={() => setHelp(!help)}><T>{help ? 'Hide translation' : 'Translate'}</T></button>
            <button className="btn bare" onClick={skip}><T>Another question</T></button>
          </div>
          {help && <p className="soft">{current.reading && <span className="reading" style={{ display: 'block', fontSize: 18 }}>{current.reading}</span>}{current.translation}</p>}
          <form className="stack wide" onSubmit={(e) => (e.preventDefault(), check())}>
            <textarea className="answer" rows={Math.min(14, 2 + current.sentences)} value={typed} onChange={(e) => type(e.target.value)} disabled={busy === 'check'} lang={tag(lang)} aria-label={t('Write your answer')}
              placeholder={lang.code === 'zh' ? t('Write in characters or pinyin. Tones are not needed.') : t('Write your answer')} onKeyDown={(e) => e.key === 'Enter' && e.ctrlKey && check()} />
            <div className="row wide between wrap">
              <span className="soft"><T n={current.sentences}>{current.sentences === 1 ? 'One sentence is enough' : 'About {n} sentences'}</T>{current.sentences > 1 && typed.trim() && ` (${sentencesIn(typed)})`}</span>
              {busy === 'check' ? <Waiting>Reading your answer</Waiting> : <button className="btn main big" disabled={!typed.trim()} title="Ctrl+Enter"><T>Check</T></button>}
            </div>
          </form>
        </section>
      ) : (
        <section className="stack">
          <h1><T>Write</T></h1>
          <p className="soft"><T>You get a question and write the answer. Answers start short and get longer as you learn.</T></p>
          {busy === 'ask' ? <Waiting>Thinking of questions for you</Waiting> : <button className="btn main big" onClick={more}><T>Start</T></button>}
        </section>
      ))}
      {!!data?.done.length && !answered && (
        <section className="stack">
          <h2><T>Earlier answers</T></h2>
          <ul className="list">
            {data.done.map((w) => (
              <li key={w.id} style={{ display: 'grid', gap: 12 }}>
                <button className="textlink" aria-expanded={shown === w.id} onClick={() => setShown(shown === w.id ? null : w.id)}><span lang={tag(lang)}>{glyphs(lang, w.question)}</span></button>
                {shown === w.id && <Feedback of={w} onBetter={improved} />}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

const Question = ({ of }: { of: Writing }) => <h1 className="question"><Text text={of.question} marks /></h1>;

/** The answer with its mistakes, then a way to say it better. That way comes a little later, so nobody waits for it. */
function Feedback({ of, fresh, onBetter }: { of: Writing; fresh?: boolean; onBetter: (w: Writing) => void }) {
  const { lang, run, toast, refresh } = useApp();
  const [help, setHelp] = useState(false);
  const [saved, setSaved] = useState<number[]>([]);
  const [thinking, setThinking] = useState(false);
  const f = of.feedback!;
  async function improve() {
    setThinking(true);
    const w = await run(() => post<Writing>(`/writing/${of.id}/better`));
    if (w) onBetter(w);
    setThinking(false);
  }
  const asked = useRef(false);
  useEffect(() => {
    if (!fresh || f.better || asked.current) return;
    asked.current = true;
    improve();
  }, []);
  const same = f.corrected === f.written || !f.corrected;
  const save = (i: number) => run(async () => {
    const fix = f.fixes[i];
    await post(`/languages/${lang.id}/words`, { words: [{ term: fix.right, kind: [...fix.right].length > 4 ? 'sentence' : 'word', notes: fix.why }], deck: 'Corrections', byKey: true });
    setSaved([...saved, i]);
    toast('Saved to your cards.');
    refresh();
  });
  return (
    <div className="stack wide feedback">
      <div className="stack wide">
        <h3><T>Your answer</T></h3>
        <div className="passage"><Text text={f.written} /></div>
        <p>{f.praise}</p>
        {f.used.length > 0 && <p className="small" style={{ color: 'var(--right)' }}><T>Used well</T>: <span lang={tag(lang)}>{glyphs(lang, f.used.join(lang.code === 'zh' ? '、' : ', '))}</span></p>}
      </div>
      {!same && <div className="stack wide"><div className="row"><h3><T>Corrected</T></h3><SoundButton onPlay={(rate) => say(f.corrected, lang, { rate })} /></div><div className="passage"><Text text={f.corrected} /></div></div>}
      {f.fixes.map((x, i) => (
        <div key={i} className="fix">
          <div className="row wrap" style={{ fontSize: 19 }} lang={tag(lang)}><s className="soft">{glyphs(lang, x.wrong)}</s><span>{glyphs(lang, x.right)}</span></div>
          <p className="small soft">{x.why}</p>
          {!saved.includes(i) && <button className="btn bare" onClick={() => save(i)}><Icon name="plus" /> <T>Save as card</T></button>}
        </div>
      ))}
      {!f.better && (thinking ? <Waiting>Finding another way to say it</Waiting> : <button className="btn bare" onClick={improve}><T>Another way to say it</T></button>)}
      {f.better && (
        <div className="stack wide">
          <div className="row"><h3><T>Another way to say it</T></h3><SoundButton onPlay={(rate) => say(f.better, lang, { rate })} /></div>
          <div className="passage"><Text text={f.better} marks /></div>
          {help ? <p className="soft">{f.betterMeaning}</p> : <button className="btn bare" onClick={() => setHelp(true)}><T>Translate</T></button>}
        </div>
      )}
    </div>
  );
}
