import { Fragment, useEffect, useRef, useState } from 'react';
import type { Difficulty, FoundText, ReadingText, Token } from '../../core/types.ts';
import { del, get, post } from '../api.ts';
import { useApp, useLoad, useStored } from '../context.ts';
import { Icon } from '../icons.tsx';
import { Dialog, Text, Waiting } from '../parts.tsx';
import { clip, say, stopSound } from '../speech.ts';

interface Open {
  text: ReadingText;
  tokens: Token[][];
  coverage: number;
}
interface Shelf {
  texts: { id: number; title: string; created: number; finished: number | null }[];
  links: FoundText[];
}

export function Read() {
  const { lang, run } = useApp();
  const { data, again } = useLoad(() => get<Shelf>(`/languages/${lang.id}/texts`), [lang.id]);
  const [open, setOpen] = useState<Open | null>(null);
  const [busy, setBusy] = useState<'write' | 'find' | null>(null);
  const [topic, setTopic] = useState('');
  const [length, setLength] = useStored('read-length', 120);
  const [pasting, setPasting] = useState(false);

  async function write() {
    setBusy('write');
    const t = await run(() => post<Open>(`/languages/${lang.id}/texts`, { topic, length }));
    setBusy(null);
    if (t) setOpen(t);
  }
  async function find() {
    setBusy('find');
    await run(() => post(`/languages/${lang.id}/find`, { topic }));
    setBusy(null);
    again();
  }
  if (open) return <Reader key={open.text.id} open={open} onClose={() => (stopSound(), setOpen(null), again())} />;
  return (
    <div className="page">
      <section className="stack">
        <h1>What do you want to read about?</h1>
        <input type="text" value={topic} onChange={(e) => setTopic(e.target.value)} aria-label="Topic" placeholder="A ghost story, the history of tea, football. Or leave it empty for a surprise" />
        <div className="row wrap wide">
          <select aria-label="Length" value={length} onChange={(e) => setLength(Number(e.target.value))} style={{ width: 150 }}>
            <option value={60}>Very short</option><option value={120}>Short</option><option value={250}>Medium</option><option value={450}>Long</option>
          </select>
          <button className="btn main" onClick={write} disabled={!!busy}>Write me a text</button>
          <button className="btn" onClick={find} disabled={!!busy}>Find real texts online</button>
          <button className="btn bare" onClick={() => setPasting(true)}>Paste my own</button>
        </div>
        {busy && <Waiting>{busy === 'write' ? 'Writing with the words you know. This can take a minute' : 'Searching the web and checking how much you can read. This can take a few minutes'}</Waiting>}
      </section>
      <div className="grid2">
        <section className="stack">
          <h2>Your texts</h2>
          {data && !data.texts.length && <p className="empty">Texts you open are kept here.</p>}
          <ul className="list">
            {data?.texts.map((t) => (
              <li key={t.id}>
                <button className="btn bare grow" style={{ justifyContent: 'flex-start', color: 'var(--text)', fontSize: 18, textAlign: 'left' }} onClick={() => run(async () => setOpen(await get(`/texts/${t.id}`)))}><span lang={lang.code}>{t.title}</span></button>
                {t.finished && <span style={{ color: 'var(--right)' }} title="Read"><Icon name="check" /></span>}
                <button className="btn icon-btn" aria-label="Delete text" onClick={() => run(async () => (await del(`/texts/${t.id}`), again()))}><Icon name="trash" /></button>
              </li>
            ))}
          </ul>
        </section>
        <section className="stack">
          <h2>Real texts near your level</h2>
          {data && !data.links.length && <p className="empty">Links to news, stories and blogs show up here, with how much of each you can already read.</p>}
          <ul className="list">
            {data?.links.map((l) => (
              <li key={l.id} style={{ alignItems: 'flex-start' }}>
                <div className="grow stack" style={{ gap: 4 }}>
                  <a href={l.url} target="_blank" rel="noreferrer" style={{ fontSize: 18, fontWeight: 600 }}><span lang={lang.code}>{l.title}</span></a>
                  <span className="small soft">{l.source}. {l.why}</span>
                  <span className="small" style={{ color: l.coverage !== null && l.coverage > 0.85 ? 'var(--right)' : 'var(--reading)' }}>{l.coverage === null ? l.checked || 'Could not be checked against your words' : `You know about ${Math.round(l.coverage * 100)}% of its words`}</span>
                </div>
                <button className="btn icon-btn" aria-label="Remove link" onClick={() => run(async () => (await del(`/links/${l.id}`), again()))}><Icon name="trash" /></button>
              </li>
            ))}
          </ul>
        </section>
      </div>
      {pasting && <Paste onClose={() => setPasting(false)} onOpen={(t) => (setPasting(false), setOpen(t))} />}
    </div>
  );
}

function Paste({ onClose, onOpen }: { onClose: () => void; onOpen: (t: Open) => void }) {
  const { lang, run } = useApp();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  return (
    <Dialog title="Read your own text" onClose={onClose}>
      <label className="field">Title<input type="text" value={title} onChange={(e) => setTitle(e.target.value)} lang={lang.code} /></label>
      <label className="field">Text<textarea rows={9} value={body} onChange={(e) => setBody(e.target.value)} lang={lang.code} /></label>
      <button className="btn main" disabled={!body.trim()} onClick={() => run(async () => onOpen(await post(`/languages/${lang.id}/texts`, { title, body })))}>Open</button>
    </Dialog>
  );
}

function Reader({ open: first, onClose }: { open: Open; onClose: () => void }) {
  const { lang, run, refresh, reward, toast, version } = useApp();
  const [open, setOpen] = useState(first);
  const [ruby, setRuby] = useStored<'none' | 'new' | 'all'>('read-ruby', 'new');
  const [shown, setShown] = useState<Set<number>>(new Set());
  const [answers, setAnswers] = useState<Set<number>>(new Set());
  const [reading, setReading] = useState<number | null>(null);
  const [finished, setFinished] = useState(!!first.text.finished);
  const lookedUp = useRef(new Set<number>());
  const reader = useRef(0);
  const { text, tokens } = open;
  useEffect(() => () => void reader.current++, []);
  useEffect(() => {
    if (version) get<Open>(`/texts/${text.id}`).then(setOpen, () => {});
  }, [version]);

  async function readAloud() {
    const mine = ++reader.current;
    if (reading !== null) return (stopSound(), setReading(null));
    for (let i = 0; i < text.sentences.length && mine === reader.current; i++) {
      setReading(i);
      if (text.sentences[i + 1]) clip(text.sentences[i + 1].text, lang).catch(() => {});
      await say(text.sentences[i].text, lang);
    }
    if (mine === reader.current) setReading(null);
  }
  const finish = (rating: Difficulty) => run(async () => {
    await post(`/languages/${lang.id}/rate`, { rating, kind: 'text', item: text.id });
    const out = await post<{ back: number; coins: number }>(`/texts/${text.id}/finish`, { lookedUp: [...lookedUp.current] });
    setFinished(true);
    if (out.coins) reward(out.coins, true);
    toast(out.back ? `Done. ${out.back === 1 ? 'One word' : `${out.back} words`} you looked up will come back in your cards.` : 'Done. The next text will fit that.');
    refresh();
  });
  const flip = (set: Set<number>, i: number) => new Set(set.has(i) ? [...set].filter((x) => x !== i) : [...set, i]);
  return (
    <div className="page">
      <div className="row between wrap">
        <button className="btn" onClick={onClose}>All texts</button>
        <div className="row wrap">
          {lang.code === 'zh' && (
            <select aria-label="Pinyin" value={ruby} onChange={(e) => setRuby(e.target.value as typeof ruby)} style={{ width: 215 }}>
              <option value="none">No pinyin</option><option value="new">Pinyin on newer words</option><option value="all">Pinyin on every word</option>
            </select>
          )}
          <button className="btn" onClick={readAloud}><Icon name="sound" /> {reading === null ? 'Read it to me' : 'Stop'}</button>
        </div>
      </div>
      <article className="stack">
        <h1><Text text={text.title} /></h1>
        <div className="legend soft">
          <span>You know about {Math.round(open.coverage * 100)}% of this.</span>
          <span><i style={{ background: 'var(--written)' }} />New to you</span><span><i style={{ background: 'var(--reading)' }} />Just started</span>
          <span>Point at a word to hear it. Click it for the meaning.</span>
        </div>
        <div className={`reader ${ruby !== 'none' && lang.code === 'zh' ? 'ruby' : ''}`}>
          {text.sentences.map((s, i) => (
            <Fragment key={i}>
              <span className="sent" style={reading === i ? { background: 'var(--panel)' } : undefined}>
                <Text text={s.text} tokens={tokens[i]} marks ruby={ruby === 'none' ? null : ruby} onOpen={(t) => t.wordId && lookedUp.current.add(t.wordId)} />
                <span className="tools"><span>
                  <button aria-label="Hear this sentence" title="Hear this sentence" onClick={() => say(s.text, lang)}><Icon name="sound" /></button>
                  {s.translation && <button aria-label="Translate this sentence" title="Translate" onClick={() => setShown(flip(shown, i))}><Icon name="eye" /></button>}
                </span></span>
              </span>
              {shown.has(i) && <span className="trans">{s.translation}</span>}{' '}
            </Fragment>
          ))}
        </div>
      </article>
      {text.questions.length > 0 && (
        <section className="stack">
          <h2>Did you follow it?</h2>
          <ul className="list">
            {text.questions.map((q, i) => (
              <li key={i}><div className="grow" style={{ fontSize: 19 }}><Text text={q.question} />{answers.has(i) && <div style={{ color: 'var(--right)' }}><Text text={q.answer} /></div>}</div><button className="btn bare" onClick={() => setAnswers(flip(answers, i))}>{answers.has(i) ? 'Hide' : 'Show answer'}</button></li>
            ))}
          </ul>
        </section>
      )}
      <section className="panel stack">
        <h2>{finished ? 'You’ve read this' : 'How hard was it?'}</h2>
        {finished ? <button className="btn main" onClick={onClose}>Read something else</button> : (
          <div className="row wrap"><button className="btn" onClick={() => finish('easy')}>Too easy</button><button className="btn main" onClick={() => finish('right')}>About right</button><button className="btn" onClick={() => finish('hard')}>Too hard</button></div>
        )}
      </section>
    </div>
  );
}
