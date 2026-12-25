import { useRef, useState } from 'react';
import type { Mapping, Preview, Role } from '../../core/anki/import.ts';
import type { Plan } from '../../core/decks.ts';
import type { Deck, Job } from '../../core/types.ts';
import { del, post, raw } from '../api.ts';
import { plural, sideName, useApp } from '../context.ts';
import { T } from '../label.tsx';
import { Icon } from '../icons.tsx';
import { Dialog } from '../parts.tsx';

export function Cards() {
  const { lang, home, focus, run, refresh, toast } = useApp();
  const file = useRef<HTMLInputElement>(null);
  const [upload, setUpload] = useState<(Preview & { token: string }) | null>(null);
  const [reading, setReading] = useState(false);
  const [removing, setRemoving] = useState<Deck | null>(null);
  if (!home) return null;

  async function open(f: File | undefined) {
    if (!f) return;
    setReading(true);
    const p = await run(async () => (await raw('POST', `/languages/${lang.id}/import`, await f.arrayBuffer())).json());
    setReading(false);
    if (p) setUpload(p);
  }
  async function save(d: Deck) {
    await run(async () => {
      const res = await raw('GET', `/decks/${d.id}/export`);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(await res.blob());
      a.download = `${d.name.replace(/[\\/:*?"<>|]/g, ' ')}.apkg`;
      a.click();
      toast('Deck saved for Anki.');
    });
  }
  return (
    <div className="page" onDragOver={(e) => e.preventDefault()} onDrop={(e) => (e.preventDefault(), open(e.dataTransfer.files[0]))}>
      <MakeDeck />
      <section className="stack">
        <div className="row between wide wrap">
          <h2><T>Decks</T></h2>
          <div className="row">
            <input ref={file} type="file" accept=".apkg,.colpkg" hidden onChange={(e) => (open(e.target.files?.[0]), (e.target.value = ''))} />
            <button className="btn" onClick={() => file.current?.click()} disabled={reading}>{reading ? <span className="spin" /> : <Icon name="plus" />} <T>Import from Anki</T></button>
            <button className="btn main" onClick={() => focus({ kind: 'cards' })}><T>Study everything</T></button>
          </div>
        </div>
        {home.decks.length === 0 && <p className="empty">No decks yet. Ask for one above, or drop an Anki file (.apkg) here.</p>}
        <ul className="list">
          {home.decks.map((d) => (
            <li key={d.id}>
              <div className="grow"><h3>{d.name.replaceAll('::', ' / ')}</h3><span className="soft small">{plural(d.words, 'card')}{d.fresh ? `, ${d.fresh.toLocaleString('en')} not started` : ''}</span></div>
              {d.due > 0 && <span className="small" style={{ color: 'var(--meaning)' }}>{d.due} due</span>}
              <button className="btn" onClick={() => focus({ kind: 'cards', deck: d.id })}><T>Study</T></button>
              <button className="btn bare" onClick={() => save(d)}><T>Export</T></button>
              <button className="btn icon-btn" aria-label={`Delete ${d.name}`} title="Delete deck" onClick={() => setRemoving(d)}><Icon name="trash" /></button>
            </li>
          ))}
        </ul>
      </section>
      {upload && <ImportDialog upload={upload} onClose={() => setUpload(null)} />}
      {removing && (
        <Dialog title={`Delete ${removing.name}?`} onClose={() => setRemoving(null)}>
          <p>You can delete only the deck and keep its words in your list, or delete the words and what you’ve learned about them too.</p>
          <div className="row wrap">
            {[[0, 'Delete deck, keep words'], [1, 'Delete deck and words']].map(([w, label]) => (
              <button key={w} className={`btn ${w ? 'danger' : 'main'}`} onClick={() => run(async () => (await del(`/decks/${removing.id}?words=${w}`), setRemoving(null), await refresh()))}>{label}</button>
            ))}
          </div>
        </Dialog>
      )}
    </div>
  );
}

function MakeDeck() {
  const { lang, home, run, refresh } = useApp();
  const [request, setRequest] = useState('');
  const bands = home?.level?.bands ?? [];
  const at = home?.level?.reached ?? -1;
  const make = (body: { request: string } | { preset: Partial<Plan> }) => run(async () => {
    await post<Job>(`/languages/${lang.id}/decks/generate`, body);
    setRequest('');
    await refresh();
  });
  const base = { levels: [], from: 1, to: 0, count: 0, topic: '' };
  const next = bands[Math.min(at + 1, bands.length - 1)];
  const quick: [string, Partial<Plan>][] = next ? [
    [`All ${next.label} words`, { ...base, deckName: `${next.label} words`, kind: 'words', source: 'level', levels: [next.label] }],
    ['1,000 most common words', { ...base, deckName: '1,000 most common words', kind: 'words', source: 'common', to: 1000 }],
    ['Sentences from the top 1,000 words', { ...base, deckName: 'Sentences from the 1,000 most common words', kind: 'sentences', source: 'common', to: 1000, count: 100 }],
    [`${next.label} sentences`, { ...base, deckName: `${next.label} sentences`, kind: 'sentences', source: 'level', levels: [next.label], count: 60 }],
  ] : [];
  return (
    <section className="stack">
      <h1><T>What do you want to learn?</T></h1>
      <form className="stack wide" onSubmit={(e) => (e.preventDefault(), request.trim() && make({ request }))}>
        <textarea value={request} onChange={(e) => setRequest(e.target.value)} aria-label="Describe a deck" placeholder={lang.code === 'zh' ? 'Example: 40 sentences for ordering food in Beijing, using HSK 2 words' : 'Example: 40 sentences for ordering in a café, using common words'}
          onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), request.trim() && make({ request }))} />
        <div className="row wrap wide between">
          <div className="row wrap" style={{ gap: 8 }}>{quick.map(([name, preset]) => <button type="button" key={name} className="chip" onClick={() => make({ preset })}>{name}</button>)}</div>
          <button className="btn main" disabled={!request.trim()}><T>Make deck</T></button>
        </div>
      </form>
      <Jobs />
    </section>
  );
}

function Jobs() {
  const { home, run, refresh, focus } = useApp();
  const jobs = home?.jobs ?? [];
  if (!jobs.length) return null;
  return (
    <ul className="list">
      {jobs.map((j) => (
        <li key={j.id}>
          <div className="grow stack" style={{ gap: 6 }}>
            <h3>{j.title}</h3>
            {j.state === 'running' ? (
              <><div className="bar"><i style={{ width: `${j.total ? Math.max(3, (100 * j.done) / j.total) : 3}%` }} /></div><span className="small soft">{j.step}{j.total ? `, ${j.done} of ${j.total}` : ''}</span></>
            ) : <span className={`small ${j.state === 'failed' ? 'error' : 'soft'}`}>{j.message}</span>}
          </div>
          {j.state === 'done' && j.deckId && <button className="btn main" onClick={() => focus({ kind: 'cards', deck: j.deckId! })}><T>Study</T></button>}
          <button className="btn bare" onClick={() => run(async () => (await del(`/jobs/${j.id}`), await refresh()))}><T>{j.state === 'running' ? 'Stop' : 'Dismiss'}</T></button>
        </li>
      ))}
    </ul>
  );
}

function ImportDialog({ upload, onClose }: { upload: Preview & { token: string }; onClose: () => void }) {
  const { lang, run, refresh, toast } = useApp();
  const [maps, setMaps] = useState<Record<string, Mapping | null>>(() => Object.fromEntries(upload.types.map((t) => [t.id, t.mapping])));
  const [keep, setKeep] = useState(upload.studied > 0);
  const [busy, setBusy] = useState(false);
  const roles: [Role, string][] = [
    ['term', sideName(lang, 'written')], ['reading', sideName(lang, 'reading')], ['meaning', sideName(lang, 'meaning')], ['audio', 'Sound'], ['picture', 'Picture'], ['example', 'Example'], ['exampleMeaning', 'Example meaning'], ['notes', 'Notes'],
  ];
  const ready = upload.types.some((t) => maps[t.id]?.term !== undefined);
  async function go() {
    setBusy(true);
    const out = await run(() => post<{ added: number; merged: number }>(`/languages/${lang.id}/import/confirm`, { token: upload.token, mappings: maps, keepProgress: keep }));
    setBusy(false);
    if (!out) return;
    toast(`${plural(out.added, 'word')} added${out.merged ? `, ${out.merged.toLocaleString('en')} joined with ones you had` : ''}.`);
    await refresh();
    onClose();
  }
  return (
    <Dialog title={`${plural(upload.notes, 'note')} from Anki`} onClose={onClose}>
      <p className="soft">Check that each side of the card comes from the right place.</p>
      {upload.types.map((t) => {
        const map = maps[t.id];
        return (
          <section key={t.id} className="stack">
            <label className="tick"><input type="checkbox" checked={!!map} onChange={(e) => setMaps({ ...maps, [t.id]: e.target.checked ? t.mapping : null })} /><span><b>{t.name}</b> <span className="soft">{plural(t.count, 'note')}</span></span></label>
            {map && (
              <div className="map">
                {roles.map(([role, label]) => (
                  <Row key={role} label={label} value={map[role]} onChange={(v) => {
                    const m = { ...map };
                    if (v === undefined) delete m[role];
                    else m[role] = v;
                    setMaps({ ...maps, [t.id]: m });
                  }} options={t.fields.map((f, i) => `${f}${t.samples[0]?.[i] ? `: ${t.samples[0][i].slice(0, 40)}` : ''}`)} />
                ))}
              </div>
            )}
          </section>
        );
      })}
      {upload.studied > 0 && <label className="tick"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /><span>Keep my Anki progress for {plural(upload.studied, 'note')}</span></label>}
      <button className="btn main" disabled={!ready || busy} onClick={go}>{busy ? 'Importing' : 'Import'}</button>
    </Dialog>
  );
}

function Row({ label, value, options, onChange }: { label: string; value: number | undefined; options: string[]; onChange: (v: number | undefined) => void }) {
  return (
    <>
      <span>{label}</span>
      <select aria-label={label} value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))}>
        <option value="">Not in this deck</option>
        {options.map((o, i) => <option key={i} value={i}>{o}</option>)}
      </select>
    </>
  );
}
