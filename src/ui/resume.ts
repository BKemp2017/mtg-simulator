// Keeps the current game in this browser, so closing the app or losing the tab doesn't end it.
import { allRaw, define } from '../engine/cards.ts';
import type { GameRecord } from '../engine/review.ts';
import { withoutPositions } from '../engine/review.ts';
import type { Game, RawCard } from '../engine/types.ts';
import { forget, readStored, store } from './prefs.ts';
import type { Setup } from './start.ts';

/** Change the number whenever the shape of a saved game changes, so old saves are ignored. */
const GAME = 'game.v3';
const CARDS = 'game-cards';

export interface SavedGame {
  setup: Setup;
  game: Game;
  /** Notes for the review. Missing in games saved before there was one. */
  record?: GameRecord;
}

/** Card text is large and rarely changes, so it's only written again when there are new cards. */
let savedCards = 0;

export function saveGame({ setup, game, record }: SavedGame) {
  const cards = allRaw();
  const recent: SavedGame = {
    setup,
    game: { ...game, log: game.log.slice(-120) },
    record: record && withoutPositions(record),
  };
  const cardsSaved = cards.length === savedCards || store(CARDS, JSON.stringify(cards));
  if (cardsSaved && store(GAME, JSON.stringify(recent))) savedCards = cards.length;
  else clearGame();
}

export function clearGame() {
  forget(GAME);
  forget(CARDS);
  savedCards = 0;
}

export function savedGame(): SavedGame | null {
  const game = readStored(GAME);
  const cards = readStored(CARDS);
  if (!game || !cards) return null;
  try {
    (JSON.parse(cards) as RawCard[]).forEach(define);
    const saved = JSON.parse(game) as SavedGame;
    return saved.game.players.length && !saved.game.over ? saved : null;
  } catch {
    return null; // damaged save
  }
}
