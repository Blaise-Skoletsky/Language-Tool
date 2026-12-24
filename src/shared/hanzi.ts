import { Converter } from 'opencc-js';

// Chinese words are kept in simplified characters, so each has one entry in the
// word base. Traditional characters are made from them when they are shown.
// Both directions keep the number of characters.

export type Script = 'simplified' | 'traditional';

const HAN = /\p{Script=Han}/u;
let down: ((s: string) => string) | null = null;
let up: ((s: string) => string) | null = null;

export function toSimplified(text: string): string {
  return HAN.test(text) ? (down ??= Converter({ from: 'tw', to: 'cn' }))(text).replace(/(?<=[显专论巨译])着/g, '著') : text; // 着 is right after a verb, but never in these words.
}

export function toTraditional(text: string): string {
  if (!HAN.test(text) || toSimplified(text) !== text) return text; // Text that is already traditional stays as its author wrote it.
  return (up ??= Converter({ from: 'cn', to: 'tw' }))(text);
}

export const inScript = (text: string, script: Script): string => (script === 'traditional' ? toTraditional(text) : toSimplified(text));
