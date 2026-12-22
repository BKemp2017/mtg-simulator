// Your saved decks, the one that's selected, and its cards.
import { useEffect, useRef, useState } from 'react';
import type { LoadedDeck, SavedDeck } from '../decks.ts';
import { dropDeck, loadDeck, pushDeck, storeDecks, syncDecks } from '../decks.ts';
import { setPref } from '../prefs.ts';
import { allDecks, BUILTIN, lastDeck, setHero } from '../start.ts';

export const newDeckId = () =>
  crypto.randomUUID?.() ?? `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** Starter decks and precons stay as they are. Changing one makes your own copy. */
export const editableCopy = (deck: SavedDeck): SavedDeck =>
  deck.builtin || deck.precon
    ? { ...deck, id: newDeckId(), builtin: undefined, precon: undefined, name: `${deck.name} (mine)` }
    : deck;

export function useDecks() {
  const [decks, setDecks] = useState(allDecks);
  const [selectedId, setSelectedId] = useState(() => lastDeck(decks).id);
  const selected = decks.find((deck) => deck.id === selectedId) ?? decks[0];
  useEffect(() => {
    syncDecks()
      .then((saved) => setDecks([...saved, ...BUILTIN]))
      .catch(() => {}); // keep this browser's copy
  }, []);

  const select = (id: string) => {
    setSelectedId(id);
    setPref('deck', id);
  };
  const replaceDecks = (next: SavedDeck[]) => {
    setDecks(next);
    storeDecks(next);
  };
  return {
    decks,
    selected,
    select,
    /** Adds a deck, or replaces the one with the same id. */
    save: (deck: SavedDeck) => {
      const exists = decks.some(({ id }) => id === deck.id);
      replaceDecks(exists ? decks.map((old) => (old.id === deck.id ? deck : old)) : [deck, ...decks]);
      void pushDeck(deck);
    },
    remove: (id: string) => {
      const rest = decks.filter((deck) => deck.id !== id);
      replaceDecks(rest);
      void dropDeck(id);
      select(rest[0].id);
    },
  };
}

/** Gets the cards for a deck, and gets them again whenever the deck changes. */
export function useLoadedDeck(saved: SavedDeck) {
  const [deck, setDeck] = useState<LoadedDeck | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  /** If you switch decks quickly, only the last one counts. */
  const latestRequest = useRef(0);

  const load = async () => {
    const request = ++latestRequest.current;
    const isLatest = () => request === latestRequest.current;
    setLoading(true);
    setError('');
    try {
      const loaded = await loadDeck(saved);
      if (!isLatest()) return;
      setDeck(loaded);
      if (!saved.builtin && !saved.precon) setHero(loaded);
    } catch {
      if (!isLatest()) return;
      setDeck(null);
      setError("Couldn't load the cards. Make sure the app was started with npm start, then try again.");
    }
    setLoading(false);
  };
  useEffect(() => void load(), [JSON.stringify(saved)]);
  return { deck, loading, error, reload: load };
}
