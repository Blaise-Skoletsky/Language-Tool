// Whisper listens to 30 seconds at a time, and a lone word is padded with 28 seconds of silence. The model
// itself doesn't need them: only its table of positions has a fixed length. This cuts the table to the length
// of the recording, by adding a few steps to the downloaded file, so a word takes a fraction of the time.

const TABLE = 'embed_positions.weight';

const bytes = (s: string) => [...s].map((c) => c.charCodeAt(0));
function size(n: number): number[] {
  const out = [];
  for (; n > 127; n = Math.floor(n / 128)) out.push((n % 128) | 128);
  return [...out, n];
}
/** One field of a protobuf message that holds a text or another message. */
const field = (id: number, value: number[] | string): number[] => {
  const v = typeof value === 'string' ? bytes(value) : value;
  return [(id << 3) | 2, ...size(v.length), ...v];
};
const node = (op: string, inputs: string[], output: string) => field(1, [...inputs.flatMap((i) => field(1, i)), ...field(2, output), ...field(4, op)]);
/** A list with one whole number. */
const number = (name: string, n: number) => field(5, [8, 1, 16, 7, ...field(7, size(n)), ...field(8, name)]);

/** Changes an encoder so that it accepts recordings of any length. Returns it as it was if it is not built as expected. */
export function anyLength(model: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  // The table itself is the one place where the name is field 8. Elsewhere it is the input of a step.
  const name = field(8, TABLE);
  let at = -1;
  for (let i = model.indexOf(name[0]); i >= 0; i = model.indexOf(name[0], i + 1)) {
    if (!name.every((b, j) => model[i + j] === b)) continue;
    if (at >= 0) return model;
    at = i;
  }
  if (at < 0) return model;
  // Two messages written after each other count as one, so steps can be added at the end.
  const graph = field(7, [
    ...node('Shape', ['input_features'], 'cut_shape'),
    ...node('Slice', ['cut_shape', 'cut_2', 'cut_3', 'cut_0'], 'cut_length'),
    ...node('Div', ['cut_length', 'cut_2'], 'cut_frames'),
    ...node('Slice', [`X${TABLE.slice(1)}`, 'cut_0', 'cut_frames', 'cut_0'], TABLE),
    ...number('cut_0', 0), ...number('cut_2', 2), ...number('cut_3', 3),
  ]);
  const out = new Uint8Array(model.length + graph.length);
  out.set(model);
  out[at + 2] = 88; // X
  out.set(graph, model.length);
  return out;
}
