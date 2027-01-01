import { useCallback, useEffect, useRef, useState } from 'react';
import type { LookalikePair, Rating, Side, StudyCard, Word } from '../../core/types.ts';
import { get, post } from '../api.ts';
import { plural, sideName, useApp, useKeys, useLoad, tag, glyphs } from '../context.ts';
import { Meaning, T } from '../label.tsx';
import { Icon } from '../icons.tsx';
import { Burst, FocusScreen, hueOf, Picture, KnowWord, SoundButton, Text, VoiceNote, Waiting, warm, WordRing, sayWord } from '../parts.tsx';
import { SayIt, useSaid } from '../say-it.tsx';
import { chime, stopSound, type VoiceKind } from '../speech.ts';

interface Done {
  done: true;
  nextDue: number | null;
  newLeft: number;
  waiting: number;
}

const RATES: [Rating, string, string][] = [[1, 'Again', 'var(--written)'], [2, 'Hard', 'var(--reading)'], [3, 'Good', 'var(--meaning)'], [4, 'Easy', 'var(--sound)']];

export function Study({ deck, daily }: { deck?: number; daily?: boolean }) {
  const { lang, state, focus, run, refresh, reward, toast } = useApp();
  const [card, setCard] = useState<StudyCard | Done | null>(null);
  const [turned, setTurned] = useState(false);
  const [count, setCount] = useState(0);
  const [serial, setSerial] = useState(0);
  const [voice, setVoice] = useState<VoiceKind | null>(null);
  const [glow, setGlow] = useState(false);
  const [quiet, setQuiet] = useState(state.settings.quiet === '1');
  const [said, setSaid] = useSaid(serial);
  const busy = useRef(false);
  const mic = useRef<(() => void) | null>(null);
  const autoplay = state.settings.autoplay !== '0' && !quiet;

  const load = useCallback(async () => {
    const next = await run(() => get<StudyCard | Done>(`/languages/${lang.id}/next?${deck ? `deck=${deck}` : ''}${quiet ? '&quiet=1' : ''}`));
    if (!next) return;
    stopSound();
    setTurned(false);
    setGlow(false);
    setVoice(null);
    setSerial((n) => n + 1);
    setCard(next);
    if (!('done' in next)) warm([next.word], lang);
  }, [lang.id, deck, quiet]);
  useEffect(() => void load(), [load]);

  const study = card && !('done' in card) ? card : null;
  const word = study?.word;
  const play = (rate = 1) => (word ? sayWord(word, lang, rate).then(setVoice) : Promise.resolve());
  useEffect(() => {
    if (study && autoplay && (study.intro || study.prompt === 'sound')) play();
  }, [serial]);

  const parts = study?.say ?? [];
  const needMic = !quiet && !study?.intro && parts.length > 0;
  const passed = !needMic || parts.every((p) => said[p]?.passed);
  useEffect(() => {
    if (needMic && passed && !turned && Object.keys(said).length) turn(true);
  }, [said]);

  function turn(good = false) {
    if (!study || turned) return;
    setTurned(true);
    setGlow(good);
    if (autoplay && study.prompt !== 'sound') setTimeout(() => play(), good ? 350 : 0);
  }
  async function rate(rating: Rating) {
    if (!study || busy.current || (rating > 2 && !passed)) return;
    busy.current = true;
    const out = await run(() => post<{ word: Word; coins: number }>(`/words/${study.word.id}/review`, { side: study.prompt, rating }));
    if (out) {
      setCount((n) => n + 1);
      if (out.word.stage !== study.word.stage && ['confident', 'known'].includes(out.word.stage)) {
        chime('win');
        toast(`${out.word.term} is now ${out.word.stage === 'known' ? 'known' : 'one you are confident with'}.`);
      }
      await load();
    }
    busy.current = false;
  }
  async function begin() {
    if (!study || busy.current) return;
    busy.current = true;
    await run(() => post(`/words/${study.word.id}/start`, { side: study.prompt }));
    await load();
    busy.current = false;
  }
  const back = () => run(async () => {
    await post(`/languages/${lang.id}/undo`);
    setCount((n) => Math.max(0, n - 1));
    await load();
  });
  const close = () => {
    stopSound();
    focus(null);
    refresh();
  };
  useKeys((e) => {
    if (e.key === 'Escape') return close();
    if (e.ctrlKey && e.key === 'z') return void back();
    if (!study || e.ctrlKey || e.metaKey) return;
    if (e.key === 'r') play();
    else if (study.intro) (e.key === ' ' || e.key === 'Enter') && (e.preventDefault(), begin());
    else if (e.key === ' ') {
      e.preventDefault();
      if (!turned) needMic ? mic.current?.() : turn();
      else rate(passed ? 3 : 1);
    } else if (e.key === 'Enter') (e.preventDefault(), turn());
    else if (turned && '1234'.includes(e.key)) rate(Number(e.key) as Rating);
  });

  const left = study ? study.counts.fresh + study.counts.learning + study.counts.review : 0;
  return (
    <FocusScreen onClose={close} progress={card ? (left ? count / (count + left) : 1) : 0} tools={study && (
      <>
        <div className="tally" title="New, still learning, and to review">
          <span><i style={{ background: 'var(--sound)' }} />{study.counts.fresh}</span>
          <span><i style={{ background: 'var(--written)' }} />{study.counts.learning}</span>
          <span><i style={{ background: 'var(--meaning)' }} />{study.counts.review}</span>
        </div>
        <button className="chip" aria-pressed={quiet} onClick={() => setQuiet(!quiet)} title="For when you can’t speak or listen"><T>Quiet</T></button>
        <button className="btn icon-btn" onClick={back} disabled={!count} aria-label="Undo the last answer" title="Undo (Ctrl+Z)"><Icon name="undo" /></button>
      </>
    )}>
      {!card && <Waiting>Getting your cards</Waiting>}
      {card && 'done' in card && <Finished done={card} count={count} daily={daily} onClose={close} onReward={reward} />}
      {study && word && (
        <>
          <div key={`${serial}-${turned}`} className={`card ${turned ? 'turned' : ''} ${glow ? 'right' : ''}`}>
            <div className="face">
              {study.intro ? <span className="cue" style={{ ['--hue' as string]: 'var(--sound)' }}><T>New word</T></span>
                : <span className="cue" style={{ ['--hue' as string]: hueOf(study.prompt) }}><T>{sideName(lang, study.prompt)}</T></span>}
              {study.intro || turned ? <Back word={word} prompt={study.intro ? undefined : study.prompt} onPlay={play} voice={voice} /> : <Front word={word} side={study.prompt} onPlay={play} voice={voice} />}
            </div>
          </div>
          {glow && <Burst count={18} y="38%" />}
          {study.intro ? (
            <>
              <p className="soft"><T>Listen, say it aloud, then carry on. It comes back in a minute.</T></p>
              <button className="btn main big" onClick={begin}><T>Got it</T></button>
            </>
          ) : (
            <>
              {needMic && <SayIt word={word} parts={parts} said={said} onSaid={setSaid} control={mic} />}
              {!turned && !needMic && <p className="soft"><T>{quiet ? 'Answer in your head, then check.' : 'Say it aloud, then check.'}</T></p>}
              {!turned && <button className={`btn big ${needMic ? '' : 'main'}`} onClick={() => turn()}><T>Show answer</T></button>}
              {turned && (
                <div className="rates">
                  {RATES.map(([n, name, hue]) => (
                    <button key={n} className="btn" style={{ ['--hue' as string]: hue }} disabled={n > 2 && !passed} onClick={() => rate(n)} title={n > 2 && !passed ? 'Say every part correctly first' : `Key ${n}`}>
                      <T>{name}</T><small>{study.intervals[n]}</small>
                    </button>
                  ))}
                </div>
              )}
              {turned && !passed && <p className="small soft"><T>Say each part correctly to use Good and Easy.</T></p>}
            </>
          )}
          <KnowWord word={word} onKnown={() => (setCount((n) => n + 1), load())} />
        </>
      )}
    </FocusScreen>
  );
}

export function Front({ word, side, onPlay, voice }: { word: Word; side: Side; onPlay: (rate?: number) => Promise<unknown>; voice: VoiceKind | null }) {
  const { lang } = useApp();
  if (side === 'sound') {
    return (
      <>
        <button className="sound-big" aria-label="Play again" onClick={() => onPlay()}><Icon name="sound" /></button>
        <VoiceNote kind={voice} />
      </>
    );
  }
  if (side === 'picture') return <Picture word={word} />;
  if (side === 'meaning') return <div className={`bigterm ${word.meaning.length > 24 ? 'long' : ''}`} style={{ fontSize: 'clamp(28px, 4vw, 44px)' }}><Meaning word={word} /></div>;
  if (side === 'reading') return <div className="bigterm" style={{ color: 'var(--reading)' }}>{word.reading}</div>;
  return <div className={`bigterm ${word.kind === 'sentence' ? 'long' : ''}`} lang={tag(lang)}>{glyphs(lang, word.term)}</div>;
}

/** Everything about a word at once. */
export function Back({ word, prompt, onPlay, voice }: { word: Word; prompt?: Side; onPlay: (rate?: number) => Promise<unknown>; voice: VoiceKind | null }) {
  const { lang } = useApp();
  const [showExample, setShowExample] = useState(false);
  return (
    <>
      <Picture word={word} />
      <div>
        <div className="row" style={{ justifyContent: 'center' }}>
          <div className={`bigterm ${word.kind === 'sentence' ? 'long' : ''}`} style={word.picture || word.emoji ? { fontSize: word.kind === 'sentence' ? 28 : 46 } : undefined} lang={tag(lang)}>
            {word.kind === 'sentence' ? <Text text={word.term} marks /> : word.term}
          </div>
          <SoundButton onPlay={(r) => onPlay(r)} />
          <SoundButton onPlay={(r) => onPlay(r)} slow label="Hear it slowly" />
        </div>
        {word.reading && <div className="reading">{word.reading}</div>}
      </div>
      <div className="mean"><Meaning word={word} /></div>
      <VoiceNote kind={voice} />
      {(word.example || word.notes) && (
        <div className="facts">
          {word.example && <div style={{ fontSize: 21 }}><Text text={word.example} marks /></div>}
          {word.example && (showExample ? <div className="soft">{word.exampleReading && <div>{word.exampleReading}</div>}{word.exampleMeaning}</div>
            : (word.exampleMeaning && <button className="btn bare" style={{ justifySelf: 'center' }} onClick={() => setShowExample(true)}><T>Show what this means</T></button>))}
          {word.notes && <p className="small soft" style={{ justifySelf: 'center' }}>{word.notes}</p>}
        </div>
      )}
      <WordRing word={word} size={46} width={11} now={prompt} />
    </>
  );
}

function Finished({ done, count, daily, onClose, onReward }: { done: Done; count: number; daily?: boolean; onClose: () => void; onReward: (n: number, big?: boolean) => void }) {
  const { home, focus, go, lang } = useApp();
  const { data: mixed } = useLoad(() => get<LookalikePair[]>(`/languages/${lang.id}/lookalikes`), []);
  useEffect(() => {
    if (count) onReward(count, true);
  }, []);
  const when = done.nextDue ? new Date(done.nextDue) : null;
  const later = when && (when.toDateString() === new Date().toDateString()
    ? `at ${when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
    : `on ${when.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}`);
  return (
    <div className="win">
      <div className="emoji">{count ? '🎉' : '☕'}</div>
      <h1>{count ? `${plural(count, 'card')} done` : 'No cards are due'}</h1>
      <p className="soft">
        {later ? `The next ones come back ${later}. ` : ''}
        {done.waiting ? `${plural(done.waiting, 'card')} waiting for when you can speak and listen. ` : ''}
        {!later && !done.newLeft ? 'Start a lesson or make a deck to get some.' : ''}
        {done.newLeft && !done.waiting ? `${plural(done.newLeft, 'new word')} left for the coming days.` : ''}
      </p>
      <div className="row wrap" style={{ justifyContent: 'center' }}>
        <button className={`btn big ${home?.hasLists && daily ? '' : 'main'}`} onClick={onClose}><T>{daily ? 'See the roadmap' : 'Done'}</T></button>
        {!!mixed?.length && <button className="btn big" onClick={() => focus({ kind: 'lookalikes' })}><T>Words you mix up</T></button>}
        <button className="btn big" onClick={() => (focus(null), go('listen'))}><T>Practise listening</T></button>
      </div>
    </div>
  );
}
