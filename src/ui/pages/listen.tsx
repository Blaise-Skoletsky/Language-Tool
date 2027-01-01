import { useEffect, useState } from 'react';
import type { ListenItem } from '../../core/listening.ts';
import { get, post } from '../api.ts';
import { useApp, useKeys, useLoad, tag } from '../context.ts';
import { Icon } from '../icons.tsx';
import { T } from '../label.tsx';
import { Shadow } from '../shadow.tsx';
import { Burst, MicButton, Pace, Practice, SoundButton, Text, VoiceNote, Waiting, type Answer } from '../parts.tsx';
import { chime, clip, say, stopSound, type VoiceKind } from '../speech.ts';

export function Listen() {
  const { lang, state, go, run, refresh, reward, finishStep } = useApp();
  const { data, error, set } = useLoad(() => get<ListenItem[]>(`/languages/${lang.id}/listen`), [lang.id]);
  const [writing, setWriting] = useState(false);
  const [at, setAt] = useState(0);
  const [right, setRight] = useState(0);
  const [coins, setCoins] = useState(0);
  const close = () => (stopSound(), go('today'), refresh());
  useEffect(() => {
    // The next two are made ready while this one plays.
    data?.slice(at, at + 3).forEach((i) => i.audio || clip(i.text, lang).catch(() => {}));
  }, [data, at]);
  async function write() {
    setWriting(true);
    const items = await run(() => post<ListenItem[]>(`/languages/${lang.id}/listen`));
    if (items) (set(items), setAt(0), setRight(0));
    setWriting(false);
  }
  async function next(ok: boolean) {
    post(`/languages/${lang.id}/heard`, { ids: [data![at].id] }).catch(() => {});
    if (at + 1 === data!.length) finishStep('listen');
    if (ok) {
      setRight(right + 1);
      const paid = await run(() => post<{ coins: number }>(`/languages/${lang.id}/pay`, { reason: 'listen' }));
      setCoins(coins + (paid?.coins ?? 0));
      if (at + 1 === data!.length) reward(coins + (paid?.coins ?? 0), true);
    }
    setAt(at + 1);
  }
  const item = data?.[at];
  return (
    <Practice progress={data?.length ? at / data.length : 0} tools={<Pace />}>
      {error && <p className="error">{error}</p>}
      {!data && !error && <Waiting>Choosing sentences</Waiting>}
      {writing ? <Waiting>Getting new sentences</Waiting> : data && (item?.shadow && state.settings.quiet !== '1' ? <Shadow key={`${at}-${item.text}`} text={item.text} reading={item.reading} meaning={item.translation} audio={item.audio} onDone={next} /> : item ? <Item key={`${at}-${item.text}`} item={item} onDone={next} /> : (
        <div className="win">
          <div className="emoji">🎧</div>
          <h1>{data.length ? `${right} of ${data.length} understood` : 'No sentences to listen to yet'}</h1>
          <p className="soft">{data.length ? 'New sentences are ready whenever you want more.' : 'The app can write some around the words you know.'}</p>
          <div className="row"><button className="btn main big" onClick={write}><T>{data.length ? 'Keep going' : 'Write some sentences'}</T></button><button className="btn big" onClick={close}><T>Done</T></button></div>
        </div>
      ))}
    </Practice>
  );
}

function Item({ item, onDone }: { item: ListenItem; onDone: (ok: boolean) => void }) {
  const { lang, run, toast } = useApp();
  const [voice, setVoice] = useState<VoiceKind | null>(null);
  const [preparing, setPreparing] = useState(true);
  const [result, setResult] = useState<boolean | null>(null);
  const [picked, setPicked] = useState(-1);
  const [typed, setTyped] = useState('');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const play = async (rate = 1) => setVoice(await say(item.text, lang, { url: item.audio ?? undefined, rate }));
  useEffect(() => {
    let live = true;
    (item.audio ? Promise.resolve() : clip(item.text, lang, { soon: true })).finally(() => live && (setPreparing(false), play()));
    return () => void (live = false);
  }, []);
  function finish(ok: boolean) {
    chime(ok ? 'right' : 'wrong');
    setResult(ok);
  }
  async function check(text: string, keys = false) {
    if (!text.trim() || result !== null) return;
    const a = await run(() => post<Answer>('/compare', { heard: text, text: item.text, lang: lang.code, typed: keys }));
    if (!a) return;
    setAnswer({ ...a, heard: text });
    finish(a.verdict === 'correct');
  }
  const pick = (i: number) => result === null && item.choices[i] !== undefined && (setPicked(i), finish(i === item.answer));
  useKeys((e) => {
    if (e.key === 'r') play();
    else if (result !== null && (e.key === 'Enter' || e.key === ' ')) (e.preventDefault(), onDone(result));
    else if (!item.dictation) pick(Number(e.key) - 1);
  });
  const save = () => run(async () => {
    if (item.wordId) await post('/words/bulk', { ids: [item.wordId], action: 'resume' });
    else await post(`/languages/${lang.id}/words`, { words: [{ term: item.text, reading: item.reading, meaning: item.translation, kind: 'sentence' }], deck: 'Saved sentences' });
    toast('Saved to your cards.');
  });
  return (
    <>
      <h2><T>{item.dictation ? 'Repeat or type what you hear' : 'What did they say?'}</T></h2>
      <div className={`card ${result === null ? '' : result ? 'right' : 'shake'}`}>
        <div className="face">
          <div className="row">
            <button className="sound-big" aria-label="Play again" onClick={() => play()} disabled={preparing}>{preparing ? <span className="spin" /> : <Icon name="sound" />}</button>
            <SoundButton onPlay={play} slow label="Hear it slowly" />
          </div>
          {result !== null && (
            <div style={{ fontSize: 27 }}>
              <Text text={item.text} marks />
              {item.reading && <div style={{ fontSize: 18, color: 'var(--reading)' }}>{item.reading}</div>}
              <div style={{ fontSize: 18 }} className="soft">{item.translation}</div>
            </div>
          )}
          <VoiceNote kind={voice} />
        </div>
      </div>
      {result && <Burst count={18} y="38%" />}
      {item.dictation ? (
        result === null ? (
          <form className="row" style={{ width: 'min(560px, 100%)' }} onSubmit={(e) => (e.preventDefault(), check(typed, true))}>
            <MicButton lang={lang.code} onHeard={check} />
            <input type="text" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={lang.code === 'zh' ? 'Or type it, in characters or pinyin' : 'Or type it here'} aria-label="What you heard" lang={tag(lang)} />
            <button className="btn" disabled={!typed.trim()}><T>Check</T></button>
          </form>
        ) : <p>{result ? <T>Correct</T> : answer ? <>You said: <span lang={tag(lang)}>{answer.heard}</span></> : 'Listen again with the text above.'} {answer?.note}</p>
      ) : (
        <div className="choices">
          {item.choices.map((c, i) => (
            <button key={i} className={`btn ${result === null ? '' : i === item.answer ? 'yes' : i === picked ? 'no' : ''}`} disabled={result !== null} onClick={() => pick(i)}><kbd>{i + 1}</kbd>{c}</button>
          ))}
        </div>
      )}
      {result === null ? <button className="btn bare" onClick={() => (setAnswer(null), finish(false))}><T>I don’t know</T></button> : (
        <div className="row"><button className="btn main big" onClick={() => onDone(result)}><T>Next</T></button><button className="btn" onClick={save}>Save sentence as card</button></div>
      )}
    </>
  );
}
