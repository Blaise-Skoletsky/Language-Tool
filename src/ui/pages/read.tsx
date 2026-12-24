import { Fragment, useEffect, useRef, useState } from 'react';
import type { Difficulty, FoundText, Question, ReadingText, Token } from '../../core/types.ts';
import { del, get, post } from '../api.ts';
import { useApp, useLoad, useStored, tag, glyphs } from '../context.ts';
import { Icon } from '../icons.tsx';
import { Cue, T } from '../label.tsx';
import { Dialog, Pace, Text, VoiceNote, Waiting } from '../parts.tsx';
import { chime, clip, say, speechReady, stopSound, type VoiceKind } from '../speech.ts';

interface Open {
  text: ReadingText;
  tokens: Token[][];
  coverage: number;
}
interface Shelf {
  texts: { id: number; title: string; created: number; finished: number | null; opened: boolean }[];
  links: FoundText[];
  preparing: boolean;
}

export function Read() {
  const { lang, run } = useApp();
  const { data, again } = useLoad(() => get<Shelf>(`/languages/${lang.id}/texts`), [lang.id]);
  // Shows texts as they become ready in the background.
  useEffect(() => {
    if (!data?.preparing) return;
    const t = setTimeout(again, 4000);
    return () => clearTimeout(t);
  }, [data]);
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
  const show = (id: number) => run(async () => setOpen(await get<Open>(`/texts/${id}`)));
  return (
    <div className="page">
      <section className="stack">
        <h1><T>Read</T></h1>
        <p className="soft"><T>Texts are prepared for you as you go and kept on this computer.</T></p>
        {data?.preparing && <Waiting>Getting more ready in the background</Waiting>}
      </section>
      <div className="grid2">
        <section className="stack">
          <h2><T>Written for you</T></h2>
          {data && !data.texts.length && <p className="empty">{data.preparing ? 'The first ones are on their way.' : 'Nothing here yet. Ask for a text below.'}</p>}
          <ul className="list">
            {data?.texts.map((t) => (
              <li key={t.id}>
                <button className="textlink grow" onClick={() => show(t.id)}><span lang={tag(lang)}>{glyphs(lang, t.title)}</span></button>
                <State finished={!!t.finished} opened={t.opened} />
                <button className="btn icon-btn" aria-label="Delete text" onClick={() => run(async () => (await del(`/texts/${t.id}`), again()))}><Icon name="trash" /></button>
              </li>
            ))}
          </ul>
        </section>
        <section className="stack">
          <h2><T>Real texts from the web</T></h2>
          {data && !data.links.length && <p className="empty"><T>News, stories and blogs near your level show up here.</T></p>}
          <ul className="list">
            {data?.links.map((l) => (
              <li key={l.id} style={{ alignItems: 'flex-start' }}>
                <div className="grow stack" style={{ gap: 4 }}>
                  {l.textId ? <button className="textlink" onClick={() => show(l.textId!)}><span lang={tag(lang)}>{glyphs(lang, l.title)}</span></button>
                    : <a className="textlink" href={l.url} target="_blank" rel="noreferrer"><span lang={tag(lang)}>{glyphs(lang, l.title)}</span></a>}
                  <span className="small soft">{l.why}</span>
                  <span className="small row" style={{ gap: 12 }}>
                    <a href={l.url} target="_blank" rel="noreferrer">{l.source || 'Open the page'}</a>
                    <span style={{ color: l.coverage !== null && l.coverage > 0.85 ? 'var(--right)' : 'var(--reading)' }}>{l.coverage === null ? 'Opens in your browser' : `You know about ${Math.round(l.coverage * 100)}%`}</span>
                  </span>
                </div>
                {l.textId && <State finished={l.finished} opened={l.opened} />}
                <button className="btn icon-btn" aria-label="Remove text" onClick={() => run(async () => (await del(`/links/${l.id}`), again()))}><Icon name="trash" /></button>
              </li>
            ))}
          </ul>
        </section>
      </div>
      <section className="panel stack">
        <h2><T>Want something else?</T></h2>
        <input type="text" value={topic} onChange={(e) => setTopic(e.target.value)} aria-label="Topic" placeholder="A ghost story, the history of tea, football. Or leave it empty for a surprise" />
        <div className="row wrap wide">
          <select aria-label="Length" value={length} onChange={(e) => setLength(Number(e.target.value))} style={{ width: 150 }}>
            <option value={60}>Very short</option><option value={120}>Short</option><option value={250}>Medium</option><option value={450}>Long</option>
          </select>
          <button className="btn main" onClick={write} disabled={!!busy}><T>Write me a text</T></button>
          <button className="btn" onClick={find} disabled={!!busy}><T>Find real texts online</T></button>
          <button className="btn bare" onClick={() => setPasting(true)}><T>Paste my own</T></button>
        </div>
        {busy && <Waiting>{busy === 'write' ? 'Writing with the words you know. This can take a minute' : 'Searching the web and checking how much you can read. This can take a few minutes'}</Waiting>}
      </section>
      {pasting && <Paste onClose={() => setPasting(false)} onOpen={(t) => (setPasting(false), setOpen(t))} />}
    </div>
  );
}

function State({ finished, opened }: { finished: boolean; opened: boolean }) {
  if (finished) return <span style={{ color: 'var(--right)' }} title="Read"><Icon name="check" /></span>;
  return opened ? null : <span className="chip on small" style={{ cursor: 'default' }}><T>New</T></span>;
}

function Paste({ onClose, onOpen }: { onClose: () => void; onOpen: (t: Open) => void }) {
  const { lang, run } = useApp();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  return (
    <Dialog title="Read your own text" onClose={onClose}>
      <label className="field"><T>Title</T><input type="text" value={title} onChange={(e) => setTitle(e.target.value)} lang={tag(lang)} /></label>
      <label className="field"><T>Text</T><textarea rows={9} value={body} onChange={(e) => setBody(e.target.value)} lang={tag(lang)} /></label>
      <button className="btn main" disabled={!body.trim()} onClick={() => run(async () => onOpen(await post(`/languages/${lang.id}/texts`, { title, body })))}><T>Open</T></button>
    </Dialog>
  );
}

function Reader({ open: first, onClose }: { open: Open; onClose: () => void }) {
  const { lang, run, refresh, reward, toast, version, finishStep } = useApp();
  const [open, setOpen] = useState(first);
  const [ruby, setRuby] = useStored<'none' | 'new' | 'all'>('read-ruby', 'new');
  const [shown, setShown] = useState<Set<number>>(new Set());
  const [voice, setVoice] = useState<VoiceKind | null>(null);
  const [reading, setReading] = useState<number | null>(null);
  const [finished, setFinished] = useState(!!first.text.finished);
  const lookedUp = useRef(new Set<number>());
  const reader = useRef(0);
  const { text, tokens } = open;
  const ready = (from: number, count: number) => text.sentences.slice(from, from + count).forEach((s) => clip(s.text, lang, { soon: from > 0 }).catch(() => {}));
  useEffect(() => {
    if (speechReady(lang.code)) ready(0, 3);
    return () => void reader.current++;
  }, []);
  useEffect(() => {
    if (version) get<Open>(`/texts/${text.id}`).then(setOpen, () => {});
  }, [version]);

  async function readAloud() {
    const mine = ++reader.current;
    if (reading !== null) return (stopSound(), setReading(null));
    for (let i = 0; i < text.sentences.length && mine === reader.current; i++) {
      setReading(i);
      ready(i + 1, 3);
      setVoice(await say(text.sentences[i].text, lang, { onKind: (k) => mine === reader.current && setVoice(k) }));
    }
    if (mine === reader.current) setReading(null);
  }
  const finish = (rating: Difficulty) => run(async () => {
    await post(`/languages/${lang.id}/rate`, { rating, kind: 'text', item: text.id });
    const out = await post<{ back: number; coins: number }>(`/texts/${text.id}/finish`, { lookedUp: [...lookedUp.current] });
    setFinished(true);
    finishStep('read');
    if (out.coins) reward(out.coins, true);
    toast(out.back ? `Done. ${out.back === 1 ? 'One word' : `${out.back} words`} you looked up will come back in your cards.` : 'Done. The next text will fit that.');
    refresh();
  });
  const flip = (set: Set<number>, i: number) => new Set(set.has(i) ? [...set].filter((x) => x !== i) : [...set, i]);
  return (
    <div className="page">
      <div className="row between wrap">
        <button className="btn" onClick={onClose}><T>All texts</T></button>
        <div className="row wrap">
          {lang.code === 'zh' && (
            <select aria-label="Pinyin" value={ruby} onChange={(e) => setRuby(e.target.value as typeof ruby)} style={{ width: 215 }}>
              <option value="none">No pinyin</option><option value="new">Pinyin on newer words</option><option value="all">Pinyin on every word</option>
            </select>
          )}
          <Pace />
          <button className="btn" onClick={readAloud}><Icon name="sound" /> <Cue>{reading === null ? 'Read it to me' : 'Stop'}</Cue></button>
        </div>
      </div>
      <article className="stack">
        <h1><Text text={text.title} /></h1>
        {text.url && <a className="small row" href={text.url} target="_blank" rel="noreferrer">Read it on {new URL(text.url).hostname.replace(/^www\./, '')} <Icon name="link" /></a>}
        {reading !== null && <VoiceNote kind={voice} />}
        <div className="legend soft">
          <span>You know about {Math.round(open.coverage * 100)}% of this.</span>
          <span><i style={{ background: 'var(--written)' }} />New to you</span><span><i style={{ background: 'var(--reading)' }} /><T>Just started</T></span>
          <span><T>Click a word for its meaning and sound.</T></span>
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
              {shown.has(i) && <span className="trans">{s.translation}</span>}{s.end ? <span className="para" /> : ' '}
            </Fragment>
          ))}
        </div>
      </article>
      <Quiz text={text} />
      <section className="panel stack">
        <h2>{finished ? 'You’ve read this' : <Cue>How hard was it?</Cue>}</h2>
        {finished ? <button className="btn main" onClick={onClose}><T>Read something else</T></button> : (
          <div className="row wrap"><button className="btn" onClick={() => finish('easy')}><Cue>Too easy</Cue></button><button className="btn main" onClick={() => finish('right')}><Cue>About right</Cue></button><button className="btn" onClick={() => finish('hard')}><Cue>Too hard</Cue></button></div>
        )}
      </section>
    </div>
  );
}

/** Questions in the language of the text. A text from the web gets them the first time it is opened. */
function Quiz({ text }: { text: ReadingText }) {
  const { lang } = useApp();
  const kept = text.questions.filter((q) => q.choices?.length);
  const [questions, setQuestions] = useState<Question[]>(kept);
  const [picked, setPicked] = useState<Record<number, number>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = () => {
    setBusy(true);
    setError('');
    post<Question[]>(`/texts/${text.id}/questions`).then(setQuestions, (e) => setError(e.message)).finally(() => setBusy(false));
  };
  useEffect(() => {
    if (!kept.length) load();
  }, []);
  const right = questions.filter((q, i) => picked[i] === q.answer).length;
  return (
    <section className="stack">
      <h2><Cue>Questions about the text</Cue></h2>
      {busy && <Waiting>Writing questions about this text</Waiting>}
      {error && <div className="row wrap"><span className="error">{error}</span><button className="btn" onClick={load}><T>Try again</T></button></div>}
      {questions.map((q, i) => (
        <div key={i} className="stack wide" style={{ gap: 8 }}>
          <div style={{ fontSize: 21 }}><Text text={q.question} /></div>
          <div className="choices">
            {q.choices.map((c, n) => (
              <button key={n} disabled={picked[i] !== undefined} className={`btn ${picked[i] === undefined ? '' : n === q.answer ? 'yes' : n === picked[i] ? 'no' : ''}`} onClick={() => (setPicked({ ...picked, [i]: n }), chime(n === q.answer ? 'right' : 'wrong'))}>
                <kbd>{n + 1}</kbd><span lang={tag(lang)} style={{ fontSize: 19 }}>{glyphs(lang, c)}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
      {questions.length > 0 && Object.keys(picked).length === questions.length && <p>{right} / {questions.length} {right === questions.length && <Cue>Well done</Cue>}</p>}
    </section>
  );
}
