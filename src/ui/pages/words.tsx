import { useEffect, useState } from 'react';
import type { Media, Stage, Word } from '../../core/types.ts';
import { get, post, put, raw } from '../api.ts';
import { plural, sideName, STAGES, useApp, useLoad, tag, glyphs } from '../context.ts';
import { T, useT } from '../label.tsx';
import { Icon } from '../icons.tsx';
import { credit, Dialog, Picture, sayWord, SoundButton, Waiting, WordRing } from '../parts.tsx';
import { StageBar } from './today.tsx';

/** The learner's own words, shown on the dictionary page while nothing is being looked up. */
export function YourWords() {
  const { lang, home, version, run, refresh, toast, openWord } = useApp();
  const t = useT();
  const [stage, setStage] = useState<Stage | ''>('');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [from, setFrom] = useState(0);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Word | null>(null);
  useEffect(() => {
    const t = setTimeout(() => (setQ(search), setFrom(0)), 200);
    return () => clearTimeout(t);
  }, [search]);
  const { data } = useLoad(() => get<{ total: number; words: Word[] }>(`/languages/${lang.id}/words?stage=${stage}&q=${encodeURIComponent(q)}&from=${from}`), [lang.id, stage, q, from, version]);
  const bulk = (action: string) => run(async () => {
    if (action === 'delete' && !confirmDelete) return setConfirm(true);
    await post('/words/bulk', { ids: [...picked], action });
    toast(`${plural(picked.size, 'word')} ${{ delete: 'deleted', suspend: 'paused', resume: 'back in your cards', known: 'marked as known', reset: 'set back to new' }[action]}.`);
    setPicked(new Set());
    setConfirm(false);
    await refresh();
  });
  const [confirmDelete, setConfirm] = useState(false);
  if (!home) return null;
  const words = data?.words ?? [];
  return (
    <>
      <section className="stack">
        <div className="row between wide"><h2><T>Your words</T></h2><button className="btn main" onClick={() => setAdding(true)}><Icon name="plus" /> <T>Add words</T></button></div>
        <StageBar counts={home.counts} />
      </section>
      <section className="stack">
        <div className="row wide wrap">
          <div className="tabs">
            {([['', 'All'], ...Object.entries(STAGES)] as [Stage | '', string][]).map(([s, label]) => <button key={s} className="chip" aria-pressed={stage === s} onClick={() => (setStage(s), setFrom(0))}><T>{label}</T></button>)}
          </div>
          <input className="grow" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Search your words')} aria-label="Search your words" style={{ minWidth: 160 }} />
        </div>
        {picked.size > 0 && (
          <div className="panel row wrap wide" style={{ position: 'sticky', top: 8, zIndex: 5, padding: '10px 18px' }}>
            <b>{picked.size} selected</b>
            <button className="btn" onClick={() => bulk('known')}><T>I know these</T></button><button className="btn" onClick={() => bulk('reset')}><T>Start over</T></button>
            <button className="btn" onClick={() => bulk('suspend')}><T>Pause</T></button><button className="btn" onClick={() => bulk('resume')}><T>Resume</T></button>
            <button className="btn danger" onClick={() => bulk('delete')}>{confirmDelete ? 'Really delete?' : 'Delete'}</button>
            <button className="btn bare" onClick={() => (setPicked(new Set()), setConfirm(false))}><T>Clear</T></button>
          </div>
        )}
        <div className="wide">
          {words.map((w) => (
            <div key={w.id} className="wordrow" style={w.suspended ? { opacity: 0.55 } : undefined}>
              <input type="checkbox" aria-label={`Select ${w.term}`} checked={picked.has(w.id)} onChange={(e) => setPicked(new Set(e.target.checked ? [...picked, w.id] : [...picked].filter((x) => x !== w.id)))} />
              <WordRing word={w} size={34} width={11} />
              <div role="button" tabIndex={0} style={{ cursor: 'pointer' }} onClick={() => openWord(w.term)} onKeyDown={(e) => e.key === 'Enter' && openWord(w.term)}><span className="term" lang={tag(lang)}>{glyphs(lang, w.term)}</span>{w.reading && <div className="small" style={{ color: 'var(--reading)' }}>{w.reading}</div>}</div>
              <div>{w.meaning || <span className="soft">No meaning yet</span>}{(w.suspended || w.assumed) && <span className="small soft"> {w.suspended ? 'Paused' : w.claimed ? 'You said you know this' : 'From your level'}</span>}</div>
              <div className="row" style={{ gap: 6 }}><SoundButton onPlay={(r) => sayWord(w, lang, r)} /><button className="btn icon-btn" aria-label={`Edit ${w.term}`} title="Edit" onClick={() => setEditing(w)}><Icon name="edit" /></button></div>
            </div>
          ))}
          {data && !words.length && <p className="empty">{q || stage ? 'Nothing matches.' : 'No words yet. Start a lesson, make a deck, or paste in words you already know.'}</p>}
        </div>
        {data && data.total > 100 && (
          <div className="row"><button className="btn" disabled={!from} onClick={() => setFrom(from - 100)}>Previous</button><span className="soft">{from + 1} to {Math.min(from + 100, data.total)} of {data.total.toLocaleString('en')}</span><button className="btn" disabled={from + 100 >= data.total} onClick={() => setFrom(from + 100)}><T>Next</T></button></div>
        )}
      </section>
      {adding && <Add onClose={() => setAdding(false)} />}
      {editing && <Edit word={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function Add({ onClose }: { onClose: () => void }) {
  const { lang, run, refresh, toast } = useApp();
  const [text, setText] = useState('');
  const [known, setKnown] = useState(false);
  const words = text.split(/\n/).map((line) => {
    const [term, ...rest] = line.split(/\t| = /);
    return { term: term.trim(), meaning: rest.join(' = ').trim() };
  }).filter((w) => w.term);
  return (
    <Dialog title="Add words" onClose={onClose}>
      <label className="field">One word on each line<textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} lang={tag(lang)} placeholder={lang.code === 'zh' ? '咖啡 = coffee\n茶' : lang.code === 'fr' ? 'le café = coffee\nle thé' : ''} /></label>
      <p className="small soft">Add a meaning after an equals sign if you like. The app fills in meanings and example sentences by itself.</p>
      <label className="tick"><input type="checkbox" checked={known} onChange={(e) => setKnown(e.target.checked)} /><span>I know these already</span></label>
      <button className="btn main" disabled={!words.length} onClick={() => run(async () => {
        const out = await post<{ added: number; already: number }>(`/languages/${lang.id}/words`, { words, known });
        toast(`${plural(out.added, 'word')} added${out.already ? `, ${out.already} already there` : ''}.`);
        await refresh();
        onClose();
      })}>Add {words.length > 0 && plural(words.length, 'word')}</button>
    </Dialog>
  );
}

/** Who made a recording or photo, under which licence, with a link to where it came from. */
function Credit({ of }: { of: Media }) {
  const text = credit(of) || 'Source';
  return <span className="small soft">{of.source.startsWith('https://') ? <a href={of.source} target="_blank" rel="noreferrer">{text}</a> : credit(of)}</span>;
}

function Edit({ word, onClose }: { word: Word; onClose: () => void }) {
  const { lang, run, refresh } = useApp();
  const [w, setW] = useState(word);
  const [pics, setPics] = useState<{ thumb: string; author: string; license: string; source: string }[] | null>(null);
  const [find, setFind] = useState('');
  const [busy, setBusy] = useState(false);
  const fields: [keyof Word, string, boolean][] = [
    ['term', sideName(lang, 'written'), true], ['reading', sideName(lang, 'reading'), false], ['meaning', sideName(lang, 'meaning'), false], ['example', 'Example', true], ['exampleMeaning', 'Example meaning', false], ['notes', 'Notes', false],
  ];
  const search = async () => {
    setBusy(true);
    setPics((await run(() => get<typeof pics>(`/words/${w.id}/pictures?q=${encodeURIComponent(find)}`))) ?? null);
    setBusy(false);
  };
  const changePicture = (action: () => Promise<Word>) => run(async () => {
    const next = await action();
    setW({ ...w, picture: next.picture });
    setPics(null);
    await refresh();
  });
  return (
    <Dialog title="Edit word" onClose={onClose}>
      <div className="stack wide">
        {fields.map(([key, label, foreign]) => <label key={key} className="field">{label}<input type="text" value={String(w[key] ?? '')} lang={foreign ? tag(lang) : undefined} onChange={(e) => setW({ ...w, [key]: e.target.value })} /></label>)}
      </div>
      {w.audio?.kind === 'person' && <span className="small soft">Recording: <Credit of={w.audio} /></span>}
      <div className="stack wide">
        <h3><T>Picture</T></h3>
        <Picture word={w} />
        {w.picture && <Credit of={w.picture} />}
        <form className="row wide wrap" onSubmit={(e) => (e.preventDefault(), search())}>
          <input className="grow" type="text" value={find} onChange={(e) => setFind(e.target.value)} placeholder={w.meaning.split(/[;,(]/)[0]} aria-label="Find a picture" />
          <button className="btn" disabled={busy}><T>Find photos</T></button>
          <label className="btn"><T>Use my own</T><input type="file" accept="image/*" hidden onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) changePicture(async () => (await raw('POST', `/words/${w.id}/picture?name=${encodeURIComponent(f.name)}`, f)).json());
          }} /></label>
          {w.picture && <button type="button" className="btn bare" onClick={() => changePicture(() => put(`/words/${w.id}/picture`))}><T>Remove</T></button>}
        </form>
        {busy && <Waiting>Searching Wikimedia Commons</Waiting>}
        {pics && (pics.length ? <div className="pics">{pics.map((p) => <button key={p.thumb} onClick={() => changePicture(() => put(`/words/${w.id}/picture`, p))} title={credit(p)}><img src={`/api/thumb?url=${encodeURIComponent(p.thumb)}`} alt={credit(p)} loading="lazy" /></button>)}</div> : <p className="soft">No photos found. Try a simpler word.</p>)}
      </div>
      <button className="btn main" onClick={() => run(async () => {
        await put(`/words/${w.id}`, Object.fromEntries(fields.map(([k]) => [k, w[k]])));
        await refresh();
        onClose();
      })}><T>Save</T></button>
    </Dialog>
  );
}
