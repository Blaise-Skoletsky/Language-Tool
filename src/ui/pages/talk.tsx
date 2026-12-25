import { useEffect, useRef, useState } from 'react';
import type { PathUnit } from '../../core/lessons.ts';
import type { ChatTurn, Difficulty, GlossEntry } from '../../core/types.ts';
import { del, get, post } from '../api.ts';
import { plural, useApp, useLoad, useStored, tag, glyphs } from '../context.ts';
import { T, useT } from '../label.tsx';
import { Icon } from '../icons.tsx';
import { MicButton, Pace, SoundButton, Text, VoiceNote, Waiting } from '../parts.tsx';
import { say, stopSound, type VoiceKind } from '../speech.ts';

const TOPICS = ['My day', 'Ordering food', 'Weekend plans', 'My family', 'Travel', 'Work or school', 'Films and music', 'Surprise me'];

export function Talk() {
  const { lang, home, run } = useApp();
  // What the unit on the path is about comes first.
  const { data: trail } = useLoad(() => (home?.hasLists ? get<{ units: PathUnit[]; current: number }>(`/languages/${lang.id}/path`) : Promise.resolve(null)), [lang.id, home?.hasLists]);
  const unit = trail?.units.find((u) => u.number === trail.current)?.title;
  const [chat, setChat] = useState<{ id: number; turns: ChatTurn[] } | null>(null);
  const [starting, setStarting] = useState(false);
  const [topic, setTopic] = useState('');
  const { data: chats, again } = useLoad(() => get<{ id: number; topic: string; created: number; turns: number }[]>(`/languages/${lang.id}/chats`), [lang.id]);

  async function start(t: string) {
    setStarting(true);
    const c = await run(() => post<{ id: number; turns: ChatTurn[] }>(`/languages/${lang.id}/chats`, { topic: t === 'Surprise me' ? '' : t }));
    setStarting(false);
    if (c) setChat(c);
  }
  if (chat) return <Chat chat={chat} onClose={() => (stopSound(), setChat(null), again())} />;
  return (
    <div className="page">
      <section className="stack">
        <h1><T>What shall we talk about?</T></h1>
        <p className="soft"><T>You get questions built from words you know. Answer aloud or type. Mistakes are explained as you go, and words you use well count towards your cards.</T></p>
        {starting ? <Waiting>Starting the conversation</Waiting> : (
          <>
            <div className="row wrap" style={{ gap: 8 }}>{[...(unit ? [unit] : []), ...TOPICS].map((t) => <button key={t} className="chip" onClick={() => start(t)}><T>{t}</T></button>)}</div>
            <form className="row wide" onSubmit={(e) => (e.preventDefault(), start(topic))}>
              <input type="text" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Or set a scene: you are a landlord and I want to rent a flat" aria-label="Topic" />
              <button className="btn main" disabled={!topic.trim()}><T>Start</T></button>
            </form>
          </>
        )}
      </section>
      {!!chats?.length && (
        <section className="stack">
          <h2><T>Earlier conversations</T></h2>
          <ul className="list">
            {chats.map((c) => (
              <li key={c.id}>
                <div className="grow"><h3>{c.topic ? <T>{c.topic}</T> : 'Open conversation'}</h3><span className="small soft">{new Date(c.created).toLocaleDateString([], { day: 'numeric', month: 'long' })}, {plural(c.turns, 'reply', 'replies')}</span></div>
                <button className="btn" onClick={() => run(async () => setChat(await get(`/chats/${c.id}`)))}><T>Continue</T></button>
                <button className="btn icon-btn" aria-label="Delete conversation" onClick={() => run(async () => (await del(`/chats/${c.id}`), again()))}><Icon name="trash" /></button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Chat({ chat, onClose }: { chat: { id: number; turns: ChatTurn[] }; onClose: () => void }) {
  const { lang, run, refresh, reward, state, finishStep } = useApp();
  const [turns, setTurns] = useState(chat.turns);
  const [sending, setSending] = useState('');
  const [typed, setTyped] = useState('');
  const t = useT();
  const [earOnly, setEarOnly] = useStored('talk-ear', false);
  const end = useRef<HTMLDivElement>(null);
  const last = turns.at(-1);
  const fresh = useRef(last?.id);
  useEffect(() => void end.current?.scrollIntoView({ behavior: 'smooth' }), [turns, sending]);

  async function send(text: string, spoken: boolean) {
    if (!text.trim() || sending) return;
    setSending(text);
    setTyped('');
    const out = await run(() => post<{ turns: ChatTurn[]; coins: number }>(`/chats/${chat.id}`, { message: text, spoken }));
    setSending('');
    if (!out) return setTyped(text);
    fresh.current = out.turns.at(-1)?.id;
    setTurns(out.turns);
    if (out.coins) reward(out.coins);
    if (out.turns.filter((t) => t.role === 'you').length >= 3) finishStep('talk');
    refresh();
  }
  const rate = (turn: ChatTurn, rating: Difficulty) => run(async () => {
    await post(`/languages/${lang.id}/rate`, { rating, kind: 'turn', item: turn.id });
    setTurns((all) => all.map((t) => (t.id === turn.id ? { ...t, rating } : t)));
  });
  return (
    <div className="talk">
      <div className="row between">
        <button className="btn" onClick={onClose}><T>End conversation</T></button>
        <button className="chip" aria-pressed={earOnly} onClick={() => setEarOnly(!earOnly)}><Icon name="eye" /> <T>Listen before reading</T></button>
        <Pace />
      </div>
      <div className="turns" aria-live="polite">
        {turns.map((t) => <Turn key={t.id} turn={t} hide={earOnly && t.id === last?.id} speak={t.id === fresh.current && state.settings.autoplay !== '0'} onRate={(r) => rate(t, r)} />)}
        {sending && <><div className="turn you"><div className="bubble" lang={tag(lang)}>{sending}</div></div><Waiting>Thinking</Waiting></>}
        <div ref={end} />
      </div>
      <form className="composer" onSubmit={(e) => (e.preventDefault(), send(typed, false))}>
        <MicButton lang={lang.code} disabled={!!sending} onHeard={(t) => send(t, true)} />
        <input type="text" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={t('Speak, or type your answer')} aria-label="Your answer" lang={tag(lang)} />
        <button className="btn main" disabled={!typed.trim() || !!sending}><T>Send</T></button>
      </form>
    </div>
  );
}

function Turn({ turn, hide, speak, onRate }: { turn: ChatTurn; hide: boolean; speak: boolean; onRate: (r: Difficulty) => void }) {
  const { lang, run, toast, refresh } = useApp();
  const [shown, setShown] = useState(false);
  const [help, setHelp] = useState(false);
  const [voice, setVoice] = useState<VoiceKind | null>(null);
  const [saved, setSaved] = useState<string[]>([]);
  const play = async (rate = 1) => setVoice(await say(turn.text, lang, { rate, onKind: setVoice }));
  useEffect(() => {
    if (turn.role === 'tutor' && speak) play();
  }, []);
  const save = (key: string, word: object, deck: string) => run(async () => {
    await post(`/languages/${lang.id}/words`, { words: [word], deck, byKey: true });
    setSaved((s) => [...s, key]);
    toast('Saved to your cards.');
    refresh();
  });
  if (turn.role === 'you') {
    return (
      <div className="turn you">
        <div className="bubble"><Text text={turn.text} /></div>
        {turn.used.length > 0 && <span className="small" style={{ color: 'var(--right)' }}>Used well: <span lang={tag(lang)}>{turn.used.join(', ')}</span></span>}
        {turn.correction && (
          <div className="fix">
            <div style={{ fontSize: 19 }}><Text text={turn.correction.corrected} /></div>
            <p className="small soft">{turn.correction.note}</p>
            <div className="row" style={{ gap: 4 }}>
              <SoundButton onPlay={(r) => say(turn.correction!.corrected, lang, { rate: r })} />
              {!saved.includes('fix') && <button className="btn bare" onClick={() => save('fix', { term: turn.correction!.corrected, kind: 'sentence', notes: turn.correction!.note }, 'Corrections')}><T>Save as card</T></button>}
            </div>
          </div>
        )}
      </div>
    );
  }
  const hidden = hide && !shown;
  const add = (g: GlossEntry) => save(g.base, { term: g.base, reading: g.reading, meaning: g.meaning, example: turn.text.length < 160 ? turn.text : '', exampleMeaning: turn.text.length < 160 ? turn.translation : '' }, 'From conversations');
  return (
    <div className="turn">
      <div className="bubble">
        <div className={hidden ? 'hiddentext' : ''} onClick={() => hidden && setShown(true)}><Text text={turn.text} marks /></div>
        {help && <div style={{ fontSize: 16, marginTop: 6 }} className="soft">{turn.reading && <div style={{ color: 'var(--reading)' }}>{turn.reading}</div>}{turn.translation}</div>}
      </div>
      <div className="row wrap" style={{ gap: 6 }}>
        <SoundButton onPlay={play} />
        <SoundButton onPlay={play} slow label="Hear it slowly" />
        <button className="btn bare" onClick={() => hidden ? setShown(true) : setHelp(!help)}><T>{hidden ? 'Show text' : help ? 'Hide translation' : 'Translate'}</T></button>
        <span className="soft small"><T>Level</T></span>
        {(['easy', 'right', 'hard'] as const).map((r) => <button key={r} className={`chip small ${turn.rating === r ? 'on' : ''}`} onClick={() => onRate(r)}><T>{{ easy: 'Too easy', right: 'About right', hard: 'Too hard' }[r]}</T></button>)}
      </div>
      <VoiceNote kind={voice} />
      {!hidden && turn.newWords.length > 0 && (
        <div className="row wrap" style={{ gap: 8 }}>
          {turn.newWords.map((g) => <button key={g.base} className="chip" disabled={saved.includes(g.base)} onClick={() => add(g)} title="Save as card"><Icon name={saved.includes(g.base) ? 'check' : 'plus'} /><span lang={tag(lang)}>{glyphs(lang, g.base)}</span><span className="soft">{g.meaning}</span></button>)}
        </div>
      )}
    </div>
  );
}
