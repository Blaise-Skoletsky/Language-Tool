import { unzipSync } from 'fflate';
import { zstdDecompressSync } from 'node:zlib';

const ENTITIES: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" };

/** Turns an Anki field into plain text, without sounds, furigana or cloze marks. */
export function plain(field: string): string {
  return field
    .replace(/\[sound:[^\]]*\]|\[anki:[^\]]*\]/g, '')
    .replace(/<(style|script)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<rt[^>]*>[\s\S]*?<\/rt>/gi, '')
    .replace(/\{\{c\d+::([\s\S]*?)(?:::[\s\S]*?)?\}\}/g, '$1')
    .replace(/<br\s*\/?>|<\/(div|p|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, name: string) => {
      const known = ENTITIES[name.toLowerCase()];
      if (known) return known;
      if (name[0] !== '#') return all;
      const n = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
    })
    .replace(/ ?([\p{Script=Han}々]+)\[([^\]]+)\]/gu, '$1')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

/** Reads the kana out of Anki furigana such as "食[た]べる". */
export function furigana(field: string): string {
  if (!/[\p{Script=Han}々]\[[^\]]+\]/u.test(field)) return '';
  return plain(field.replace(/ ?[\p{Script=Han}々]+\[(?!sound:)([^\]]+)\]/gu, '$1'));
}

export function soundFile(field: string): string {
  return field.match(/\[sound:([^\]]+)\]/)?.[1] ?? '';
}

export function imageFile(field: string): string {
  const src = field.match(/<img[^>]+src\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
  const name = src?.[1] ?? src?.[2] ?? src?.[3] ?? '';
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

/** Reads zip members by name, without unpacking the rest of a large deck. */
export function unzip(data: Uint8Array, want: (name: string) => boolean): Record<string, Uint8Array> {
  return unzipSync(data, { filter: (f) => want(f.name) && f.originalSize < 1_500_000_000 });
}

const ZSTD = 0xfd2fb528;

export function maybeZstd(data: Uint8Array): Uint8Array {
  if (data.length < 4) return data;
  const magic = new DataView(data.buffer, data.byteOffset, 4).getUint32(0, true);
  return magic === ZSTD ? zstdDecompressSync(data) : data;
}

/** Media list: zip member name -> file name. Handles the JSON form and the newer protobuf form. */
export function mediaNames(raw: Uint8Array): Map<string, string> {
  const data = maybeZstd(raw);
  const out = new Map<string, string>();
  if (!data.length) return out;
  if (data[0] === 0x7b) {
    for (const [k, v] of Object.entries(JSON.parse(new TextDecoder().decode(data)))) out.set(k, String(v));
    return out;
  }
  let index = 0;
  for (const [field, value] of protobuf(data)) {
    if (field !== 1 || typeof value === 'number') continue;
    let name = '';
    let member = String(index++);
    for (const [f, v] of protobuf(value)) {
      if (f === 1 && typeof v !== 'number') name = new TextDecoder().decode(v);
      if (f === 255 && typeof v === 'number') member = String(v);
    }
    out.set(member, name);
  }
  return out;
}

export function* protobuf(data: Uint8Array): Generator<[number, number | Uint8Array]> {
  let i = 0;
  const varint = () => {
    let value = 0;
    for (let mul = 1; ; mul *= 128) {
      if (i >= data.length) throw new Error('The media list in this deck is damaged.');
      const b = data[i++];
      value += (b & 127) * mul;
      if (b < 128) return value;
    }
  };
  while (i < data.length) {
    const tag = varint();
    const field = Math.floor(tag / 8);
    const wire = tag % 8;
    if (wire === 0) yield [field, varint()];
    else if (wire === 2) {
      const n = varint();
      yield [field, data.subarray(i, i + n)];
      i += n;
    } else if (wire === 1) i += 8;
    else if (wire === 5) i += 4;
    else throw new Error('The media list in this deck is damaged.');
  }
}
