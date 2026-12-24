import { inScript } from '../shared/hanzi.ts';
import { tag, useApp } from './context.ts';

// Fixed prompts in the language being learned. The first levels see the
// learner's own language underneath, and later it shows when pointed at.

const PHRASES = {
  heard: ['What did you hear?', '你听到了什么？', 'Qu’est-ce que tu as entendu ?'],
  said: ['What did they say?', '他们说了什么？', 'Qu’est-ce qu’ils ont dit ?'],
  repeat: ['Repeat or type what you hear', '请重复或写出你听到的话。', 'Répète ou écris ce que tu entends.'],
  means: ['What does this mean?', '这是什么意思？', 'Qu’est-ce que ça veut dire ?'],
  how: ['How do you say this?', '这个怎么说？', 'Comment est-ce qu’on dit ça ?'],
  which: ['Which one is this?', '是哪一个？', 'C’est lequel ?'],
  questions: ['Questions about the text', '关于课文的问题', 'Questions sur le texte'],
  hard: ['How hard was it?', '难不难？', 'C’était difficile ?'],
  tooEasy: ['Too easy', '太容易', 'Trop facile'],
  justRight: ['About right', '正好', 'Juste bien'],
  tooHard: ['Too hard', '太难', 'Trop difficile'],
  correct: ['Correct', '对了！', 'Correct !'],
  wrong: ['Not quite', '不对', 'Pas tout à fait'],
  next: ['Next', '下一个', 'Suivant'],
  newWord: ['New word', '生词', 'Nouveau mot'],
  write: ['Write this character', '写这个字', 'Écris ce caractère'],
  watch: ['Watch the strokes', '看笔顺', 'Regarde les traits'],
  well: ['Well done', '很好！', 'Très bien !'],
  readMe: ['Read it to me', '读给我听', 'Lis-moi le texte'],
  stop: ['Stop', '停', 'Stop'],
  fill: ['Fill the gap', '填空', 'Complète la phrase'],
  order: ['Put the words in order', '排列词语', 'Mets les mots dans l’ordre'],
} as const;

export type CueName = keyof typeof PHRASES;

export function useCue() {
  const { lang, home, state } = useApp();
  const column = state.settings.immersion === '0' ? 0 : lang.code === 'zh' ? 1 : lang.code === 'fr' ? 2 : 0;
  return {
    target: column > 0,
    /** Beginners always see what it means. */
    help: column > 0 && (home?.level?.reached ?? -1) < 1,
    text: (name: CueName) => (column === 1 ? inScript(PHRASES[name][1], lang.script) : PHRASES[name][column]),
    english: (name: CueName) => PHRASES[name][0],
  };
}

export function Cue({ name }: { name: CueName }) {
  const { lang } = useApp();
  const cue = useCue();
  if (!cue.target) return <>{cue.english(name)}</>;
  return (
    <span className="phrase" title={cue.english(name)}>
      <span lang={tag(lang)}>{cue.text(name)}</span>
      {cue.help && <small>{cue.english(name)}</small>}
    </span>
  );
}
