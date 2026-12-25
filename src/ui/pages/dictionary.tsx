import { useEffect, useState } from 'react';
import type { Sense } from '../../core/dictionary.ts';
import type { DictEntry, Example, Word } from '../../core/types.ts';
import { toTraditional } from '../../shared/hanzi.ts';
import { get, post } from '../api.ts';
import { glyphs, STAGES, tag, useApp, useLoad } from '../context.ts';
import { Meaning, T } from '../label.tsx';
import { Icon } from '../icons.tsx';
import { Dialog, SoundButton, Text, Waiting, WordRing } from '../parts.tsx';
import { say } from '../speech.ts';
import { YourWords } from './words.tsx';

export function Dictionary() {
  const { lang, version } = useApp();
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<DictEntry | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setQ(typed.trim()), 220);
    return () => clearTimeout(t);
  }, [typed]);
  const { data, error } = useLoad(() => (q ? get<DictEntry[]>(`/languages/${lang.id}/dictionary?q=${encodeURIComponent(q)}`) : Promise.resolve([])), [lang.id, q, version]);
  const own = lang.name.replace(/ \(.*/, '');
  return (
    <div className="page">
      <section className="stack">
        <h1><T>Dictionary</T></h1>
        <div className="lookup"><input type="search" value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Look up a word" placeholder={lang.code === 'zh' ? 'Characters, pinyin or English: 茶, cha, tea' : `A word in ${own} or ${lang.native}`} /></div>
        {error && <p className="error">{error}</p>}
        {q && <Results key={q} q={q} entries={data ?? []} loading={!data} onOpen={setOpen} />}
      </section>
      {!q && <YourWords />}
      {open && <Entry entry={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Results({ q, entries, loading, onOpen }: { q: string; entries: DictEntry[]; loading: boolean; onOpen: (e: DictEntry) => void }) {
  const { lang, run } = useApp();
  const [answers, setAnswers] = useState<DictEntry[] | null>(null);
  const [asking, setAsking] = useState(false);
  const ask = async () => {
    setAsking(true);
    setAnswers((await run(() => post<DictEntry[]>(`/languages/${lang.id}/dictionary/ask`, { q }))) ?? null);
    setAsking(false);
  };
  const row = (e: DictEntry, i: number) => (
    <button key={`${e.source}${e.term}${e.reading}${i}`} className="entry" onClick={() => onOpen(e)}>
      <span><span className="term" lang={tag(lang)}>{glyphs(lang, e.term)}</span>{e.reading && <span className="small" style={{ color: 'var(--reading)', display: 'block' }}>{e.reading}</span>}</span>
      <span className="gloss">{e.meaning || <span className="soft">Open to look it up</span>}</span>
      <span className="small soft">{e.wordId ? 'In your words' : e.level}</span>
    </button>
  );
  return (
    <div className="stack wide">
      {answers && <><h2>From the AI</h2><div className="wide">{answers.length ? answers.map(row) : <p className="soft">It found nothing for that.</p>}</div>{entries.length > 0 && <h2><T>From the dictionary</T></h2>}</>}
      <div className="wide">{entries.map(row)}</div>
      {loading && <Waiting>Looking</Waiting>}
      {!loading && !entries.length && !answers && (
        <p className="soft">Nothing on this computer matches “{q}”. {lang.code !== 'zh' && <button className="btn bare" onClick={() => onOpen({ term: q, traditional: '', reading: '', meaning: '', level: '', wordId: null, source: '' })}>Open it as a word</button>}</p>
      )}
      {!answers && <button className="btn" onClick={ask} disabled={asking}>{asking ? <><span className="spin" style={{ width: 18, height: 18 }} /> Asking</> : `Ask the AI about “${q}”`}</button>}
    </div>
  );
}

/** Everything about one word, whether or not it is saved. */
export function Entry({ entry: given, onClose }: { entry: DictEntry; onClose: () => void }) {
  const { lang } = useApp();
  const { data } = useLoad(() => (given.meaning ? Promise.resolve([]) : get<DictEntry[]>(`/languages/${lang.id}/dictionary?q=${encodeURIComponent(given.term)}`)), [given.term]);
  if (!data) return null;
  return <Opened entry={data.find((e) => e.term === given.term && e.meaning) ?? given} onClose={onClose} />;
}

function Opened({ entry, onClose }: { entry: DictEntry; onClose: () => void }) {
  const { lang, run, refresh, toast, draw, version } = useApp();
  const at = `/languages/${lang.id}/dictionary`;
  const term = encodeURIComponent(entry.term);
  const { data: more } = useLoad(() => get<{ links: { name: string; url: string }[]; word: Word | null }>(`${at}/more?term=${term}`), [entry.term, version]);
  const { data: senses, error: offline } = useLoad(() => (lang.code === 'zh' ? Promise.resolve([]) : get<Sense[]>(`${at}/wiktionary?term=${term}`)), [entry.term]);
  const { data: examples, set } = useLoad(() => get<Example[]>(`${at}/examples?term=${term}`), [entry.term]);
  const [asked, setAsked] = useState<DictEntry | null>(null);
  const [busy, setBusy] = useState('');
  const word = more?.word;
  const reading = entry.reading || word?.reading || asked?.reading || '';
  const meaning = entry.meaning || word?.meaning || asked?.meaning || senses?.[0]?.meanings.slice(0, 3).join('; ') || '';
  const during = async (what: string, action: () => Promise<void>) => {
    setBusy(what);
    await run(action);
    setBusy('');
  };
  const add = (known: boolean) => run(async () => {
    const e = examples?.[0];
    const { ids } = await post<{ ids: number[] }>(`/languages/${lang.id}/words`, { words: [{ term: entry.term, reading, meaning: meaning.split('; ').slice(0, 4).join('; '), example: e?.text, exampleReading: e?.reading, exampleMeaning: e?.translation }], byKey: true, known, deck: known ? undefined : 'Saved words' });
    if (word && known) await post('/words/bulk', { ids, action: 'known' });
    toast(known ? 'Marked as known.' : 'Saved to your cards.');
    await refresh();
  });
  const other = lang.code === 'zh' && entry.term !== toTraditional(entry.term) ? (lang.script === 'traditional' ? `Simplified: ${entry.term}` : `Traditional: ${toTraditional(entry.term)}`) : '';
  return (
    <Dialog title="" onClose={onClose}>
      <div className="row wide between">
        <div>
          <div className="bigterm" style={{ fontSize: 46 }} lang={tag(lang)}>{glyphs(lang, entry.term)}</div>
          {reading && <div className="reading">{reading}</div>}
          <span className="small soft">{[other, entry.level].filter(Boolean).join('. ')}</span>
        </div>
        <div className="row"><SoundButton onPlay={(rate) => say(entry.term, lang, { word: true, reading, rate })} /><SoundButton slow label="Hear it slowly" onPlay={(rate) => say(entry.term, lang, { word: true, reading, rate })} /></div>
      </div>
      {(entry.meaning || word?.meaning || asked?.meaning) && <p style={{ fontSize: 19 }}><Meaning word={{ meaning: entry.meaning || word?.meaning || asked!.meaning, definition: word?.definition }} /></p>}
      {senses?.map((s, i) => <div key={i}><b>{s.part}</b><ol className="points" style={{ fontSize: 17 }}>{s.meanings.map((m, n) => <li key={n}>{m}</li>)}</ol></div>)}
      {!senses && !offline && <Waiting>Looking in Wiktionary</Waiting>}
      {!meaning && (senses || offline) && (
        <div className="row wrap"><span className="soft">{offline || 'Wiktionary has no entry for this form.'}</span><button className="btn" disabled={!!busy} onClick={() => during('ask', async () => setAsked((await post<DictEntry[]>(`${at}/ask`, { q: entry.term }))[0] ?? null))}><T>Ask the AI</T></button></div>
      )}
      <div className="row wrap">
        {word ? <span className="row"><WordRing word={word} size={30} width={12} /> <T>{STAGES[word.stage]}</T>{word.suspended ? ', paused' : ''}</span> : <button className="btn main" disabled={!meaning} onClick={() => add(false)}><Icon name="plus" /> <T>Save as card</T></button>}
        {word?.stage !== 'known' && <button className="btn" onClick={() => add(true)}><T>I know this</T></button>}
        {lang.code === 'zh' && <button className="btn" onClick={() => (onClose(), draw(entry.term))}><Icon name="draw" /> <T>Draw it</T></button>}
      </div>
      <div className="stack wide">
        <h3><T>Examples</T></h3>
        {!examples && <Waiting>Looking for sentences</Waiting>}
        {examples?.map((e, i) => (
          <div key={i} className="row wide" style={{ alignItems: 'flex-start' }}>
            <SoundButton onPlay={(rate) => say(e.text, lang, { rate })} />
            <div className="grow"><div style={{ fontSize: 20 }}><Text text={e.text} /></div>{e.reading && <div className="small" style={{ color: 'var(--reading)' }}>{e.reading}</div>}<div className="soft">{e.translation}</div></div>
            <span className="small soft">{e.source}</span>
          </div>
        ))}
        {examples && <button className="btn" disabled={!!busy} onClick={() => during('write', async () => set([...examples, ...(await post<Example[]>(`${at}/examples`, { term: entry.term, meaning }))]))}>{busy === 'write' ? 'Writing' : <T>{examples.length ? 'Write more examples' : 'Write some examples'}</T>}</button>}
      </div>
      {more && <div className="row wrap"><span className="soft"><T>Look in</T></span>{more.links.map((l) => <a key={l.name} className="btn" href={l.url} target="_blank" rel="noreferrer">{l.name} <Icon name="link" /></a>)}</div>}
    </Dialog>
  );
}
