// Talks to the local card server and remembers saved decks in this browser.
import type { CardDef, RawCard } from '../engine/types.ts';
import { define, getDef } from '../engine/cards.ts';
import type { Deck, Entry } from '../engine/deck.ts';
import { guessCommander, parseList } from '../engine/deck.ts';

export interface SavedDeck {
  id: string;
  name: string;
  text: string;
  commanders?: string[];
  art?: Record<string, RawCard>;
  builtin?: boolean;
  precon?: string;
}

export async function fetchCards(
  entries: Pick<Entry, 'name' | 'set' | 'num'>[],
): Promise<{ cards: (RawCard | null)[]; offline: boolean }> {
  const r = await fetch('/api/cards', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ entries }),
  });
  if (!r.ok) throw new Error('The card server did not answer.');
  return r.json();
}
export async function fetchPrintings(name: string): Promise<RawCard[]> {
  const r = await fetch(`/api/printings?name=${encodeURIComponent(name)}`);
  if (!r.ok) throw new Error('offline');
  return (await r.json()).cards;
}

export async function loadDeck(saved: SavedDeck): Promise<Deck & { offline: boolean }> {
  const { entries, bad } = parseList(saved.text);
  const { cards, offline } = await fetchCards(entries);
  const missing = [...bad];
  const xs = entries.flatMap((entry, i) => {
    const raw = cards[i];
    if (!raw) {
      missing.push(entry.name);
      return [];
    }
    const art = saved.art?.[raw.name];
    const card = art
      ? {
          ...raw,
          id: art.id,
          set: art.set,
          collector_number: art.collector_number,
          artist: art.artist,
          hasBackImage: art.hasBackImage,
        }
      : raw;
    /* chosen art, but always today's rules text */ define(card);
    return [{ entry, card }];
  });
  let cmd =
    saved.commanders
      ?.map((n) => xs.find((x) => x.card.name === n)?.card.id)
      .filter((x): x is string => !!x) ?? [];
  if (!cmd.length) cmd = guessCommander(xs, define);
  const rows = new Map<string, number>();
  for (const x of xs) {
    const n = x.entry.count - (cmd.includes(x.card.id) ? 1 : 0);
    if (n > 0) rows.set(x.card.id, (rows.get(x.card.id) ?? 0) + n);
  }
  return {
    id: saved.id,
    name: saved.name,
    commanders: cmd,
    rows: [...rows].map(([def, n]) => ({ def, count: n })),
    text: saved.text,
    missing,
    offline,
  };
}

const KEY = 'commander-trainer.decks.v1';
const SYNCED = 'commander-trainer.decks-synced';
const send = async (method: string, id: string, saved?: SavedDeck) => {
  const r = await fetch(`/api/decks/${id}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: saved && JSON.stringify(saved),
  });
  if (!r.ok) throw new Error('save failed');
};
/** The list kept by the server is the real one, so every device sees the same decks. This browser's copy is for when it can't be reached. */
export async function syncDecks(): Promise<SavedDeck[]> {
  const get = async () => {
    const r = await fetch('/api/decks');
    if (!r.ok) throw new Error('offline');
    return (await r.json()).decks as SavedDeck[];
  };
  let list = await get();
  let synced = false;
  try {
    synced = localStorage.getItem(SYNCED) === '1';
  } catch {
    /* private window */
  }
  if (!synced) {
    for (const saved of savedDecks())
      if (!list.some((deck) => deck.id === saved.id)) await send('PUT', saved.id, saved);
    list = await get();
    mark(true);
  }
  storeDecks(list);
  return list;
}
const mark = (ok: boolean) => {
  try {
    if (ok) localStorage.setItem(SYNCED, '1');
    else localStorage.removeItem(SYNCED);
  } catch {
    /* private window */
  }
};
export const pushDeck = (saved: SavedDeck) => send('PUT', saved.id, saved).catch(() => mark(false));
export const dropDeck = (id: string) => send('DELETE', id).catch(() => {});

export interface Precon {
  file: string;
  name: string;
  code: string;
  date: string;
}
export async function fetchPrecons(): Promise<Precon[]> {
  const r = await fetch('/api/precons');
  if (!r.ok) throw new Error('offline');
  return (await r.json()).precons;
}
export async function fetchPrecon(file: string): Promise<SavedDeck> {
  const r = await fetch(`/api/precon?file=${encodeURIComponent(file)}`);
  if (!r.ok) throw new Error('offline');
  const d = await r.json();
  return {
    id: `pre-${file.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 70)}`,
    name: `${d.name} (${d.date.slice(0, 4)})`,
    text: d.text,
    precon: file,
  };
}
/** Precons the computer plays well: more of their cards run by themselves, and they won most of our test games. */
export const GOOD: [name: string, code: string, about: string][] = [
  ['Vampiric Bloodlust', 'C17', 'Edgar Markov: a fast vampire swarm'],
  ['Draconic Domination', 'C17', 'The Ur-Dragon: huge five-color dragons'],
  ['Sliver Swarm', 'CMM', 'Slivers that power each other up'],
  ['Wretched Ranks', 'FDC', 'Ghoulcaller Gisa: zombies'],
  ['Draconic Destruction', 'SCD', 'Atarka: red and green dragons'],
  ['Animated Army', 'BLC', 'Bello: artifacts that come alive and attack'],
  ['Tramplesaurus Rex', 'FDC', 'Ghalta: giant dinosaurs'],
  ['Chaos Incarnate', 'SCD', 'Kardur: demons that force fights'],
  ['First Flight', 'SCD', 'Isperia: flyers and control'],
  ["Urza's Iron Alliance", 'BRC', 'Urza: an artifact army'],
  ['Blood Rites', 'LCC', 'Clavileño: vampires and demons'],
  ['Eternal Might', 'DRC', 'Temmet: zombies'],
];

export function savedDecks(): SavedDeck[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
export function storeDecks(d: SavedDeck[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(d.filter((saved) => !saved.builtin)));
  } catch {
    /* private window: decks last until the tab closes */
  }
}

// ---- images ----
export function imageUrl(definition: CardDef, face = 0, size: 'normal' | 'large' = 'normal'): string | null {
  if (definition.token && definition.id.startsWith('tok:')) {
    const t = tokens.get(definition.id);
    return t ? `/img/${size}/${t}-front.jpg` : null;
  }
  return `/img/${size}/${definition.id}-${face && definition.raw.hasBackImage ? 'back' : 'front'}.jpg`;
}
const tokens = new Map<string, string>();
const asked = new Set<string>();
const subs = new Set<() => void>();
export const onTokens = (f: () => void) => {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};
export const tokenCount = () => tokens.size;
export function wantToken(id: string) {
  if (asked.has(id)) return;
  asked.add(id);
  const definition = getDef(id);
  const face = definition.faces[0];
  const plain = face.types.includes('Creature');
  const q = new URLSearchParams({
    name: definition.name,
    p: face.power === undefined ? '' : String(face.power),
    t: face.toughness === undefined ? '' : String(face.toughness),
    colors: face.colors.join(''),
    kw: plain ? face.script.keywords.join(',') : '',
  });
  fetch(`/api/token?${q}`)
    .then((r) => r.json())
    .then((r) => {
      if (r.card) {
        tokens.set(id, r.card.id);
        subs.forEach((s) => s());
      }
    })
    .catch(() => asked.delete(id));
}
