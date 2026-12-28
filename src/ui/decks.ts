// Saved decks: loading, storing, and keeping every device in step.
import { define } from '../engine/cards.ts';
import type { Deck } from '../engine/deck.ts';
import { guessCommander, parseList } from '../engine/deck.ts';
import type { RawCard } from '../engine/types.ts';
import { fetchCards, fetchPreconList, getJson, sendJson } from './cardServer.ts';
import { forget, readStored, store } from './prefs.ts';

export interface SavedDeck {
  id: string;
  name: string;
  text: string;
  commanders?: string[];
  /** Chosen printings, by card name. */
  art?: Record<string, RawCard>;
  /** The id in its Moxfield link. */
  moxfield?: string;
  builtin?: boolean;
  /** The file it came from, if it's an official precon. */
  precon?: string;
}
export type LoadedDeck = Deck & { offline: boolean };

/** The art the player picked, but always with today's rules text. */
const withArt = (card: RawCard, art?: RawCard): RawCard =>
  art
    ? {
        ...card,
        id: art.id,
        set: art.set,
        collector_number: art.collector_number,
        artist: art.artist,
        hasBackImage: art.hasBackImage,
      }
    : card;

/** Turns a pasted list into a deck that's ready to play. */
export async function loadDeck(saved: SavedDeck): Promise<LoadedDeck> {
  const { entries, bad } = parseList(saved.text);
  const { cards, offline } = await fetchCards(entries);
  const missing = [...bad];
  const found = entries.flatMap((entry, i) => {
    const raw = cards[i];
    if (!raw) {
      missing.push(entry.name);
      return [];
    }
    const card = withArt(raw, saved.art?.[raw.name]);
    define(card);
    return [{ entry, card }];
  });
  const chosen = (saved.commanders ?? []).flatMap(
    (name) => found.find(({ card }) => card.name === name)?.card.id ?? [],
  );
  const commanders = chosen.length ? chosen : guessCommander(found, define);

  const counts = new Map<string, number>();
  for (const { entry, card } of found) {
    const inDeck = entry.count - (commanders.includes(card.id) ? 1 : 0);
    if (inDeck > 0) counts.set(card.id, (counts.get(card.id) ?? 0) + inDeck);
  }
  return {
    id: saved.id,
    name: saved.name,
    commanders,
    rows: [...counts].map(([def, count]) => ({ def, count })),
    text: saved.text,
    missing,
    offline,
  };
}

export async function fetchPrecon(file: string): Promise<SavedDeck> {
  const { name, date, text } = await fetchPreconList(file);
  return {
    id: `pre-${file.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 70)}`,
    name: `${name} (${date.slice(0, 4)})`,
    text,
    precon: file,
  };
}

// ---- Storage ----
// The server's list is the real one, so every device sees the same decks. This browser keeps a copy
// for when the server can't be reached.

const DECKS = 'decks.v1';
const SYNCED = 'decks-synced';

export function savedDecks(): SavedDeck[] {
  try {
    const decks = JSON.parse(readStored(DECKS) ?? '[]');
    return Array.isArray(decks) ? decks : [];
  } catch {
    return [];
  }
}
export const storeDecks = (decks: SavedDeck[]) =>
  store(DECKS, JSON.stringify(decks.filter((deck) => !deck.builtin)));

const fetchDecks = async () => (await getJson<{ decks: SavedDeck[] }>('/api/decks')).decks;
const sendDeck = (deck: SavedDeck) => sendJson('PUT', `/api/decks/${deck.id}`, deck);

export async function syncDecks(): Promise<SavedDeck[]> {
  let decks = await fetchDecks();
  // Decks saved while the server was away haven't reached it yet.
  if (readStored(SYNCED) !== '1') {
    for (const saved of savedDecks()) if (!decks.some((deck) => deck.id === saved.id)) await sendDeck(saved);
    decks = await fetchDecks();
    store(SYNCED, '1');
  }
  storeDecks(decks);
  return decks;
}
export const pushDeck = (deck: SavedDeck) => sendDeck(deck).catch(() => forget(SYNCED));
export const dropDeck = (id: string) => sendJson('DELETE', `/api/decks/${id}`).catch(() => {});
