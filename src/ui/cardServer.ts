// Talks to the small local server, which fetches from Scryfall and MTGJSON and remembers the results.
import type { Entry } from '../engine/deck.ts';
import type { RawCard } from '../engine/types.ts';

export async function getJson<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
}
export const sendJson = <T>(method: string, url: string, body?: unknown) =>
  getJson<T>(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

type CardRequest = Pick<Entry, 'name' | 'set' | 'num'>;
/** One result per request, in the same order. Null if there's no such card. */
export const fetchCards = (entries: CardRequest[]) =>
  sendJson<{ cards: (RawCard | null)[]; offline: boolean }>('POST', '/api/cards', { entries });

export const fetchPrintings = async (name: string) =>
  (await getJson<{ cards: RawCard[] }>(`/api/printings?name=${encodeURIComponent(name)}`)).cards;

/** Finds real art for a token. */
export const fetchToken = async (description: Record<string, string>) =>
  (await getJson<{ card: RawCard | null }>(`/api/token?${new URLSearchParams(description)}`)).card;

export interface Precon {
  file: string;
  name: string;
  code: string;
  date: string;
}
export const fetchPrecons = async () => (await getJson<{ precons: Precon[] }>('/api/precons')).precons;
export const fetchPreconList = (file: string) =>
  getJson<{ name: string; date: string; text: string }>(`/api/precon?file=${encodeURIComponent(file)}`);
