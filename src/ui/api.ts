import type { Deck, Job, Labels, Language, Level, StageCounts } from '../core/types.ts';

export class ApiError extends Error {}

async function send(method: string, path: string, body?: unknown): Promise<Response> {
  const raw = body instanceof Blob || body instanceof ArrayBuffer;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method, body: body === undefined ? undefined : raw ? (body as BodyInit) : JSON.stringify(body), headers: raw || body === undefined ? {} : { 'Content-Type': 'application/json' },
    });
  } catch {
    throw new ApiError('The app stopped answering. Close it and open it again.');
  }
  if (!res.ok) throw new ApiError((await res.json().catch(() => null))?.error ?? 'Something went wrong inside the app. Try again.');
  return res;
}

const json = async <T>(method: string, path: string, body?: unknown): Promise<T> => (await send(method, path, body)).json();

export const get = <T>(path: string) => json<T>('GET', path);
export const post = <T>(path: string, body: unknown = {}) => json<T>('POST', path, body);
export const put = <T>(path: string, body: unknown = {}) => json<T>('PUT', path, body);
export const del = <T>(path: string, body?: unknown) => json<T>('DELETE', path, body);
export const raw = send;

export interface AppState {
  languages: Language[];
  /** `voice` tells whether the app can speak it, and so whether it can be learned. */
  catalog: { code: string; iso3: string; name: string; voice: boolean }[];
  settings: Record<string, string>;
  provider: 'claude' | 'codex';
  budget: { used: number; limit: number };
}

export interface Home {
  counts: StageCounts;
  decks: Deck[];
  stats: { today: number; streak: number; recall: number | null; forecast: number[] };
  level: Level | null;
  wallet: { coins: number; owned: string[]; freezes: number; theme: string };
  streak: { days: number; today: boolean };
  levelUp: string | null;
  jobs: Job[];
  hasLists: boolean;
  labels: Labels;
  /** Enough words are started to write with. */
  writing: boolean;
  /** Pairs of words that the learner mixes up and that wait for a round. */
  mixups: { count: number; pairs: [string, string][] };
}
