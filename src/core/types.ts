export type Stage = 'unknown' | 'learning' | 'confident' | 'known';
export type Side = 'written' | 'reading' | 'meaning' | 'sound' | 'picture';
export type Rating = 1 | 2 | 3 | 4;
export type Provider = 'claude' | 'codex';
export type Difficulty = 'easy' | 'right' | 'hard';
export type Verdict = 'correct' | 'close' | 'wrong';

export interface Language {
  id: number;
  code: string;
  name: string;
  native: string;
  nativeCode: string;
  offset: number;
  newPerDay: number;
  /** Which Chinese characters to show. Other languages ignore it. */
  script: 'simplified' | 'traditional';
  sides: Side[];
}

export interface Level {
  /** Index of the highest level reached, or -1 for level 0. */
  reached: number;
  label: string;
  next: string | null;
  /** How far towards the next level, from 0 to 1. */
  progress: number;
  bands: { label: string; about: string; known: number; total: number }[];
  official: boolean;
}

export interface SideState {
  side: Side;
  stage: Stage;
  due: number;
}

/** The app's own text: English label to its text and reading in the language being learned, and whether the learner knows its words. */
export type Labels = Record<string, [text: string, reading: string, ready: boolean]>;

export interface WritingFeedback {
  /** The answer in the normal script, for one that was typed in pinyin. */
  written: string;
  fits: boolean;
  praise: string;
  corrected: string;
  fixes: { wrong: string; right: string; why: string }[];
  better: string;
  betterMeaning: string;
  used: string[];
}

/** A question to answer in writing, with the answer once there is one. */
export interface Writing {
  id: number;
  question: string;
  reading: string;
  translation: string;
  /** About how many sentences the answer should have. */
  sentences: number;
  answer: string;
  answered: number;
  feedback: WritingFeedback | null;
}

export interface Word {
  id: number;
  langId: number;
  kind: 'word' | 'sentence';
  term: string;
  reading: string;
  meaning: string;
  example: string;
  exampleReading: string;
  exampleMeaning: string;
  notes: string;
  /** What it means, in the language being learned. Empty until the learner is far enough. */
  definition: string;
  emoji: string;
  stage: Stage;
  /** Counted as known because of the chosen level, not because it was tested. */
  assumed: boolean;
  /** The learner said they know it. */
  claimed: boolean;
  suspended: boolean;
  audio: Media | null;
  picture: Media | null;
  sides: SideState[];
}

export interface Media {
  url: string;
  kind: 'person' | 'deck' | 'own';
  author: string;
  license: string;
  source: string;
}

/** A word in the shape that the AI, imports and the add form all produce. */
export interface NewWord {
  term: string;
  reading?: string;
  meaning?: string;
  example?: string;
  exampleReading?: string;
  exampleMeaning?: string;
  notes?: string;
  emoji?: string;
  pictureQuery?: string;
  kind?: 'word' | 'sentence';
  /** Meanings a learner could take for this one, used as wrong answers. */
  near?: string[];
}

/** One answer of a multiple-choice question. Without a term it is only a meaning. */
export interface Option {
  term: string;
  reading: string;
  meaning: string;
}

/** Four answers for each way of asking: by ear, by eye, and for the word itself. */
export type Quiz = Record<'hear' | 'read' | 'find', Option[]>;

/** One question about a pair: pick the word by ear, pick it by its meaning, or pick the meaning. */
export interface LookalikeAsk {
  kind: 'hear' | 'find' | 'read';
  /** The id of the right answer. */
  word: number;
}

/** Two words that the learner mixes up. */
export interface LookalikePair {
  a: Word;
  b: Word;
  asks: LookalikeAsk[];
}

export type StageCounts = Record<Stage, number>;

export interface Deck {
  id: number;
  name: string;
  words: number;
  due: number;
  fresh: number;
}

export interface StudyCard {
  word: Word;
  prompt: Side;
  /** A word seen for the first time is shown in full before it is tested. */
  intro: boolean;
  /** What the learner should say aloud before turning the card. */
  say: ('word' | 'meaning')[];
  intervals: Record<Rating, string>;
  counts: { fresh: number; learning: number; review: number };
}

export interface GlossEntry {
  surface: string;
  base: string;
  reading: string;
  meaning: string;
}

export interface ReadingText {
  id: number;
  title: string;
  /** Where a text from the web comes from, or empty. */
  url: string;
  created: number;
  finished: number | null;
  rating: Difficulty | null;
  /** `end` marks the last sentence of a paragraph. */
  sentences: { text: string; translation: string; end?: boolean }[];
  glossary: GlossEntry[];
  questions: Question[];
}

export interface Token {
  text: string;
  word: boolean;
  wordId: number | null;
  stage: Stage | null;
  gloss: GlossEntry | null;
}

export interface FoundText {
  id: number;
  title: string;
  url: string;
  source: string;
  why: string;
  /** Share of running words that are in the word base, or null when the page could not be read. */
  coverage: number | null;
  checked: string;
  /** The copy to read inside the app, or null when the page could not be opened. */
  textId: number | null;
  opened: boolean;
  finished: boolean;
}

export interface ChatTurn {
  id: number;
  role: 'you' | 'tutor';
  text: string;
  reading: string;
  translation: string;
  correction: { corrected: string; note: string } | null;
  used: string[];
  missed: string[];
  newWords: GlossEntry[];
  rating: Difficulty | null;
}

export interface ProviderStatus {
  installed: boolean;
  signedIn: boolean;
  /** True when the sign-in is a subscription and not an API key. */
  subscription: boolean;
  detail: string;
  path: string;
  /** The model that answers. */
  model: string;
}

export interface DictEntry {
  term: string;
  /** Traditional characters where they differ. */
  traditional: string;
  reading: string;
  meaning: string;
  level: string;
  /** The learner's own card for this word. */
  wordId: number | null;
  source: string;
}

export interface Example {
  text: string;
  reading: string;
  translation: string;
  source: string;
}

export interface Question {
  question: string;
  choices: string[];
  answer: number;
}

export interface Job {
  id: number;
  langId: number;
  title: string;
  step: string;
  done: number;
  total: number;
  state: 'running' | 'done' | 'failed' | 'stopped';
  message: string;
  deckId: number | null;
}

/** What a recording of one word is compared with. */
export interface Expected {
  /** Every form that counts as right. */
  want: string[];
  others: string[];
}

/** The parts of the level test, in order. `check` asks a few more words before a level is lowered. */
export type TestStage = 'words' | 'speaking' | 'understanding' | 'writing' | 'check';
/** Pick a word's meaning, say a word, pick what a sentence means by eye or by ear, or write a sentence. */
export type TestKind = 'word' | 'say' | 'read' | 'hear' | 'write';

export interface TestItem {
  kind: TestKind;
  /** The word or sentence itself, which is never asked twice. */
  id: string;
  band: number;
  text: string;
  reading: string;
  meaning: string;
  choices: string[];
  answer: number;
}

export interface TestAnswer {
  kind: TestKind;
  id: string;
  band: number;
  /** `skip` when the answer says nothing about the learner, such as a word the app could not make out. */
  result: 'right' | 'wrong' | 'skip';
  meaning?: string;
}
