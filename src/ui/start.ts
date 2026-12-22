// Turns "this deck, this mode, these opponents" into a game that's ready to deal.
import type { Mode, RawCard } from '../engine/types.ts';
import { getDef } from '../engine/cards.ts';
import type { Deck } from '../engine/deck.ts';
import { deckCards } from '../engine/deck.ts';
import type { SeatSpec } from '../engine/game.ts';
import { HORDE, HORDE_CARDS, hordeDeck } from '../engine/horde.ts';
import type { Difficulty } from '../engine/horde.ts';
import type { SavedDeck } from './data.ts';
import { fetchCards, loadDeck, savedDecks } from './data.ts';
import type { Setup } from './Home.tsx';
import { getPref, setPref } from './prefs.ts';
import kaalia from '../data/decks/kaalia.txt?raw';
import green from '../data/decks/green.txt?raw';
import red from '../data/decks/red.txt?raw';
import white from '../data/decks/white.txt?raw';

export const BUILTIN: SavedDeck[] = [
  { id: 'kaalia', name: 'Kaalia, demons and dragons', text: kaalia, builtin: true },
  { id: 'green', name: 'Goreclaw, big green creatures', text: green, builtin: true },
  { id: 'red', name: 'Krenko, goblin swarm', text: red, builtin: true },
  { id: 'white', name: 'Lyra, angels', text: white, builtin: true },
];
export const FOES = ['green', 'red', 'white'];
const read = (k: string) => {
  try {
    return localStorage.getItem(`commander-trainer.${k}`);
  } catch {
    return null;
  }
};

export const allDecks = () => [...savedDecks(), ...BUILTIN];
export const lastDeck = (decks: SavedDeck[]) => decks.find((saved) => saved.id === read('deck')) ?? decks[0];
export const lastMode = () => getPref<Mode>('mode', ['goldfish', 'horde', 'duel', 'pod'], 'goldfish');
export const lastLevel = () => getPref<Difficulty>('difficulty', ['easy', 'normal', 'hard'], 'easy');
export const lastFoes = () => {
  const v = (read('foes') ?? '').split(',');
  return FOES.map((f, i) => v[i] || f);
};
export const foeDeck = (decks: SavedDeck[], foes: string[], i: number) =>
  decks.find((saved) => saved.id === foes[i]) ?? BUILTIN.find((saved) => saved.id === FOES[i])!;

/** The commander on the title screen. Nothing is stored until you've played or added a deck. */
export interface Hero {
  id: string;
  name: string;
  artist?: string;
}
export const getHero = (): Hero | null => {
  try {
    const h = JSON.parse(read('hero') ?? 'null');
    return typeof h?.id === 'string' && typeof h?.name === 'string' ? h : null;
  } catch {
    return null;
  }
};
export function setHero(deck: Deck) {
  if (!deck.commanders.length) return;
  const definition = getDef(deck.commanders[0]);
  setPref(
    'hero',
    JSON.stringify({ id: definition.id, name: definition.faces[0].name, artist: definition.raw.artist }),
  );
}

export async function buildGame(o: {
  deck: Deck;
  mode: Mode;
  level: Difficulty;
  decks: SavedDeck[];
  foes: string[];
}): Promise<Setup> {
  const { deck, mode, level } = o;
  const seats: SeatSpec[] = [
    { name: 'You', seat: 'human', commanders: deck.commanders, cards: deckCards(deck) },
  ];
  if (mode === 'goldfish') seats.push({ name: 'Practice target', seat: 'dummy', commanders: [], cards: [] });
  if (mode === 'horde') {
    const { cards } = await fetchCards(HORDE_CARDS.map(([name]) => ({ name })));
    seats.push({
      name: 'The horde',
      seat: 'horde',
      commanders: [],
      cards: hordeDeck(
        cards.filter((raw): raw is RawCard => !!raw),
        level,
      ),
    });
  }
  if (mode === 'duel' || mode === 'pod')
    for (const i of mode === 'duel' ? [0] : [0, 1, 2]) {
      const saved = foeDeck(o.decks, o.foes, i);
      const d = await loadDeck(saved);
      if (!d.commanders.length) throw new Error(`${saved.name} has no commander.`);
      const base = getDef(d.commanders[0]).name.split(/[,/]/)[0].trim();
      let name = base;
      for (let k = 2; seats.some((seat) => seat.name === name); k++) name = `${base} ${k}`;
      seats.push({ name, seat: 'ai', commanders: d.commanders, cards: deckCards(d) });
    }
  setHero(deck);
  return { mode, seats, skill: level, hordeSetup: mode === 'horde' ? HORDE[level].setup : 0 };
}
/** Same deck, mode and opponents as last time. */
export async function quickPlay(): Promise<Setup> {
  const decks = allDecks();
  const deck = await loadDeck(lastDeck(decks));
  if (!deck.commanders.length) throw new Error(`${deck.name} has no commander.`);
  if (deck.commanders.length + deck.rows.reduce((a, r) => a + r.count, 0) < 40)
    throw new Error('missing cards');
  return buildGame({ deck, mode: lastMode(), level: lastLevel(), decks, foes: lastFoes() });
}
