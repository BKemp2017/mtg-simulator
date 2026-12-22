// Turns "this deck, this mode, these opponents" into a game that's ready to deal.
import green from '../data/decks/green.txt?raw';
import kaalia from '../data/decks/kaalia.txt?raw';
import red from '../data/decks/red.txt?raw';
import white from '../data/decks/white.txt?raw';
import { getDef } from '../engine/cards.ts';
import type { Deck } from '../engine/deck.ts';
import { deckCards } from '../engine/deck.ts';
import type { SeatSpec } from '../engine/game.ts';
import type { Difficulty } from '../engine/horde.ts';
import { HORDE, HORDE_CARDS, hordeDeck } from '../engine/horde.ts';
import type { Mode, Skill } from '../engine/types.ts';
import { fetchCards } from './cardServer.ts';
import type { SavedDeck } from './decks.ts';
import { loadDeck, savedDecks } from './decks.ts';
import { getPref, readStored, setPref } from './prefs.ts';

/** Everything `newGame` needs. Kept around for "Play again". */
export interface Setup {
  mode: Mode;
  seats: SeatSpec[];
  hordeSetup?: number;
  skill?: Skill;
}

/** Smaller decks run out of cards too fast to be worth playing. */
export const SMALLEST_DECK = 40;

export const BUILTIN: SavedDeck[] = [
  { id: 'kaalia', name: 'Kaalia, demons and dragons', text: kaalia, builtin: true },
  { id: 'green', name: 'Goreclaw, big green creatures', text: green, builtin: true },
  { id: 'red', name: 'Krenko, goblin swarm', text: red, builtin: true },
  { id: 'white', name: 'Lyra, angels', text: white, builtin: true },
];
const DEFAULT_FOES = ['green', 'red', 'white'];

// ---- What you chose last time ----

export const allDecks = () => [...savedDecks(), ...BUILTIN];
export const lastDeck = (decks: SavedDeck[]) =>
  decks.find((deck) => deck.id === readStored('deck')) ?? decks[0];
export const lastMode = () => getPref<Mode>('mode', ['goldfish', 'horde', 'duel', 'pod'], 'goldfish');
export const lastLevel = () => getPref<Difficulty>('difficulty', ['easy', 'normal', 'hard'], 'easy');
export const lastFoes = () => {
  const saved = (readStored('foes') ?? '').split(',');
  return DEFAULT_FOES.map((foe, i) => saved[i] || foe);
};
/** The deck for one opponent. Falls back to a starter deck if the chosen one was deleted. */
export const foeDeck = (decks: SavedDeck[], foes: string[], i: number) =>
  decks.find((deck) => deck.id === foes[i]) ?? BUILTIN.find((deck) => deck.id === DEFAULT_FOES[i])!;

/** The commander on the title screen. Nothing is stored until you've played or added a deck. */
export interface Hero {
  id: string;
  name: string;
  artist?: string;
}
export function getHero(): Hero | null {
  try {
    const hero = JSON.parse(readStored('hero') ?? 'null');
    return typeof hero?.id === 'string' && typeof hero?.name === 'string' ? hero : null;
  } catch {
    return null;
  }
}
export function setHero(deck: Deck) {
  if (!deck.commanders.length) return;
  const { id, faces, raw } = getDef(deck.commanders[0]);
  setPref('hero', JSON.stringify({ id, name: faces[0].name, artist: raw.artist }));
}

// ---- Building the game ----

interface GameChoices {
  deck: Deck;
  mode: Mode;
  level: Difficulty;
  decks: SavedDeck[];
  foes: string[];
}

export async function buildGame({ deck, mode, level, decks, foes }: GameChoices): Promise<Setup> {
  const you: SeatSpec = {
    name: 'You',
    seat: 'human',
    commanders: deck.commanders,
    cards: deckCards(deck),
  };
  const others = await otherSeats(mode, level, (i) => foeDeck(decks, foes, i));
  setHero(deck);
  return {
    mode,
    seats: [you, ...others],
    skill: level,
    hordeSetup: mode === 'horde' ? HORDE[level].setup : 0,
  };
}

async function otherSeats(
  mode: Mode,
  level: Difficulty,
  deckFor: (i: number) => SavedDeck,
): Promise<SeatSpec[]> {
  switch (mode) {
    case 'goldfish':
      return [{ name: 'Practice target', seat: 'dummy', commanders: [], cards: [] }];
    case 'horde': {
      const { cards } = await fetchCards(HORDE_CARDS.map(([name]) => ({ name })));
      const found = cards.filter((card) => card !== null);
      return [{ name: 'The horde', seat: 'horde', commanders: [], cards: hordeDeck(found, level) }];
    }
    case 'duel':
      return computerSeats([deckFor(0)]);
    case 'pod':
      return computerSeats([deckFor(0), deckFor(1), deckFor(2)]);
  }
}

async function computerSeats(decks: SavedDeck[]): Promise<SeatSpec[]> {
  const seats: SeatSpec[] = [];
  for (const saved of decks) {
    const deck = await loadDeck(saved);
    if (!deck.commanders.length) throw new Error(`${saved.name} has no commander.`);
    // Opponents go by their commander's first name: "Krenko", then "Krenko 2".
    const name = getDef(deck.commanders[0]).name.split(/[,/]/)[0].trim();
    let uniqueName = name;
    for (let n = 2; seats.some((seat) => seat.name === uniqueName); n++) uniqueName = `${name} ${n}`;
    seats.push({
      name: uniqueName,
      seat: 'ai',
      commanders: deck.commanders,
      cards: deckCards(deck),
    });
  }
  return seats;
}

/** Same deck, mode and opponents as last time. */
export async function quickPlay(): Promise<Setup> {
  const decks = allDecks();
  const deck = await loadDeck(lastDeck(decks));
  if (!deck.commanders.length) throw new Error(`${deck.name} has no commander.`);
  if (deck.commanders.length + deckCards(deck).length < SMALLEST_DECK) throw new Error('missing cards');
  return buildGame({ deck, mode: lastMode(), level: lastLevel(), decks, foes: lastFoes() });
}
