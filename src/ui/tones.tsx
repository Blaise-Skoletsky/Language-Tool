import { useEffect, useMemo } from 'react';
import type { Word } from '../core/types.ts';
import { ideal, type Tone, type ToneResult } from '../shared/tones.ts';
import { useApp } from './context.ts';
import { Icon } from './icons.tsx';
import { T } from './label.tsx';
import { sayWord } from './parts.tsx';
import { ownClip, play, playBoth } from './speech.ts';

export interface Spoken {
  results: ToneResult[];
  audio: Float32Array;
}

const SHAPE: Record<Tone, string> = {
  1: 'stays high and level', 2: 'rises, like asking “what?”', 3: 'dips low, then rises', 4: 'falls fast, like a firm “no!”', 5: 'is short and light',
};
/** Inside a word a third tone does not rise again. */
const shape = (r: ToneResult, last: boolean) => (r.target.tone === 3 && !last ? 'stays low' : SHAPE[r.target.tone]);
const LIKE: Record<Tone, string> = { 1: 'level', 2: 'rising', 3: 'low', 4: 'falling', 5: 'light' };

const WIDE = 104;
const HIGH = 92;
const at = (values: number[]) => values.map((v, i) => `${12 + (i / (values.length - 1)) * (WIDE - 24)},${HIGH - 8 - ((v - 0.7) / 4.6) * (HIGH - 16)}`).join(' ');

/** A link to a recording that is let go of with the screen. */
export function useOwn(audio: Float32Array | null): string {
  const url = useMemo(() => (audio ? ownClip(audio) : ''), [audio]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return url;
}

/** The melody of each syllable on top of the right one, and what to change. */
export function Tones({ word, said }: { word: Word; said: Spoken }) {
  const { lang } = useApp();
  const own = useOwn(said.audio);
  const { results } = said;
  const last = results.at(-1);
  const off = results.filter((r) => r.state === 'off');
  const clear = results.every((r) => r.state === 'right');
  return (
    <div className="tones">
      <div className="shapes">
        {results.map((r, i) => {
          const { target, state, drawn, like } = r;
          return (
            <figure key={i} className={state}>
              <svg width={WIDE} height={HIGH} viewBox={`0 0 ${WIDE} ${HIGH}`} role="img" aria-label={`${target.syllable} ${shape(r, r === last)}${like ? `. Yours sounded ${LIKE[like]}` : ''}`}>
                <polyline className="wanted" points={at(ideal(target.tone, r === last, results[i - 1]?.target.tone))} />
                {drawn && <polyline className="yours" points={at(drawn)} />}
              </svg>
              <figcaption>{target.syllable}{state === 'right' && <Icon name="check" />}</figcaption>
            </figure>
          );
        })}
        <ul className="key small soft"><li className="wanted">Right tone</li><li className="yours">You</li></ul>
      </div>
      <p aria-live="polite">
        {off.length ? off.map((r, i) => <span key={i} style={{ display: 'block' }}><b>{r.target.syllable}</b> sounded more {LIKE[r.like!]}. This tone {shape(r, r === last)}.</span>)
          : clear ? 'Your tones are right.' : 'Compare the lines. The app could not tell every tone for sure.'}
      </p>
      <div className="row">
        <button className="btn" onClick={() => playBoth(() => sayWord(word, lang), own)}><Icon name="sound" /> <T>Hear both</T></button>
        <button className="btn bare" onClick={() => play(own)}><T>Hear yourself</T></button>
      </div>
      {off.length > 0 && <p className="small soft">The word still counts. Press the microphone to try the tone again.</p>}
    </div>
  );
}
