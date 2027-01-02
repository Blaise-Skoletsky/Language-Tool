import { useEffect, useRef, useState } from 'react';
import { melody } from '../shared/pitch.ts';
import { post } from './api.ts';
import { tag, useApp, useKeys } from './context.ts';
import { Icon } from './icons.tsx';
import { T } from './label.tsx';
import { MicButton, SoundButton, Text, VoiceNote, type Answer } from './parts.tsx';
import { clip, playBoth, samplesOf, say, type VoiceKind } from './speech.ts';
import { useOwn } from './tones.tsx';

/** One sentence to repeat right after the speaker. Then both voices play back to back. */
export function Shadow({ text, reading, meaning, audio, onDone }: {
  text: string;
  reading: string;
  meaning: string;
  /** A recording of a person, if there is one. */
  audio?: string | null;
  /** True once the learner has said it. */
  onDone: (said: boolean) => void;
}) {
  const { lang, run } = useApp();
  const [phase, setPhase] = useState<'preparing' | 'playing' | 'turn'>('preparing');
  const [voice, setVoice] = useState<VoiceKind | null>(null);
  const [own, setOwn] = useState<Float32Array | null>(null);
  const [model, setModel] = useState<Float32Array | null>(null);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const ownUrl = useOwn(own);
  const mic = useRef<(() => void) | null>(null);
  const live = useRef(true);
  const round = useRef(0);
  const speak = async (rate = 1) => setVoice(await say(text, lang, { url: audio ?? undefined, rate }));

  /** Plays the sentence and opens the microphone when it ends. */
  async function start(rate = 1) {
    const mine = ++round.current;
    setPhase('playing');
    await speak(rate);
    if (!live.current || mine !== round.current) return;
    setPhase('turn');
    // The last echo of the speaker must not count as the learner.
    setTimeout(() => live.current && mine === round.current && mic.current?.(), 150);
  }
  useEffect(() => {
    live.current = true;
    (async () => {
      const url = audio ?? (await clip(text, lang, { soon: true }).catch(() => null))?.url;
      if (!live.current) return;
      if (url) fetch(url).then((r) => r.blob()).then(samplesOf).then((s) => live.current && setModel(s)).catch(() => {});
      start();
    })();
    return () => void (live.current = false);
  }, []);
  useEffect(() => {
    if (ownUrl) playBoth(speak, ownUrl);
  }, [ownUrl]);

  async function heard(said: string) {
    const a = await run(() => post<Answer>('/compare', { heard: said, text, lang: lang.code }));
    if (a && live.current) setAnswer(a);
  }
  const again = () => (setAnswer(null), start());
  useKeys((e) => {
    if (e.key === 'r') speak();
    else if (e.key === 'Enter' && own) (e.preventDefault(), onDone(true));
    else if (e.key === ' ' && phase === 'turn') (e.preventDefault(), mic.current?.());
  });
  return (
    <>
      <h2><T>Listen, then repeat</T></h2>
      <div className="card">
        <div className="face">
          <div style={{ fontSize: 29 }}><Text text={text} /></div>
          {reading && <div style={{ fontSize: 19, color: 'var(--reading)' }}>{reading}</div>}
          <div className="soft">{meaning}</div>
          {own && <div className="melodies">{model && <Melody audio={model} name="Speaker" />}<Melody audio={own} name="You" yours /></div>}
          <div className="row"><SoundButton onPlay={speak} /><SoundButton onPlay={speak} slow label="Hear it slowly" /></div>
          <VoiceNote kind={voice} />
        </div>
      </div>
      <div className="row">
        <MicButton lang={lang.code} control={mic} disabled={phase !== 'turn'} onAudio={(a) => (setAnswer(null), setOwn(a))} onHeard={heard} />
        <p aria-live="polite" style={{ maxWidth: 420 }}>
          {phase === 'preparing' ? 'Getting the sound ready' : phase === 'playing' ? 'Listen' : !own ? <T>Your turn</T>
            : answer ? <>{answer.verdict === 'correct' ? <T>Correct</T> : answer.verdict === 'close' ? 'Close.' : 'The app heard something else.'} {answer.verdict !== 'correct' && answer.heard && <span lang={tag(lang)}>{answer.heard}</span>}</> : 'Compare the two voices.'}
        </p>
      </div>
      <div className="row wrap" style={{ justifyContent: 'center' }}>
        {own ? (
          <>
            <button className="btn" onClick={() => playBoth(speak, ownUrl)}><Icon name="sound" /> <T>Hear both</T></button>
            <button className="btn" onClick={again}><T>Try again</T></button>
            <button className="btn main big" onClick={() => onDone(true)}><T>Next</T></button>
          </>
        ) : <button className="btn" onClick={() => onDone(false)}><T>I can’t speak now</T></button>}
      </div>
    </>
  );
}

const WIDE = 520;
const HIGH = 54;

/** How a voice goes up and down through a sentence. It is shown to compare, and never marked. */
function Melody({ audio, name, yours }: { audio: Float32Array; name: string; yours?: boolean }) {
  const [lines, setLines] = useState<string[]>([]);
  useEffect(() => setLines(draw(audio)), [audio]);
  return (
    <div className={yours ? 'yours' : 'wanted'}>
      <span className="small">{name}</span>
      <svg viewBox={`0 0 ${WIDE} ${HIGH}`} aria-hidden="true">{lines.map((points, i) => <polyline key={i} points={points} />)}</svg>
    </div>
  );
}

function draw(audio: Float32Array): string[] {
  const { pitch } = melody(audio);
  const voiced = pitch.filter((p) => !Number.isNaN(p)).sort((a, b) => a - b);
  if (voiced.length < 10) return [];
  const middle = voiced[voiced.length >> 1];
  const first = pitch.findIndex((p) => !Number.isNaN(p));
  const last = pitch.findLastIndex((p) => !Number.isNaN(p));
  const lines: string[][] = [[]];
  for (let i = first; i <= last; i++) {
    if (Number.isNaN(pitch[i])) {
      if (lines.at(-1)!.length) lines.push([]);
      continue;
    }
    // Nine semitones up or down fill the height, the same for every voice.
    const y = HIGH / 2 - (Math.max(-9, Math.min(9, pitch[i] - middle)) / 9) * (HIGH / 2 - 5);
    lines.at(-1)!.push(`${(5 + ((i - first) / (last - first)) * (WIDE - 10)).toFixed(1)},${y.toFixed(1)}`);
  }
  return lines.filter((l) => l.length > 2).map((l) => l.join(' '));
}
