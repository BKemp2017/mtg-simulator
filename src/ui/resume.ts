// Keeps the current game in this browser, so closing the app or losing the tab doesn't end it.
import { allRaw, define } from '../engine/cards.ts';
import type { Game, RawCard } from '../engine/types.ts';
import type { Setup } from './Home.tsx';

const G = 'commander-trainer.game.v2',
  C = 'commander-trainer.game-cards';
let cards = 0;
export function saveGame(setup: Setup, game: Game) {
  try {
    const raws = allRaw();
    if (raws.length !== cards) {
      localStorage.setItem(C, JSON.stringify(raws));
      cards = raws.length;
    }
    localStorage.setItem(G, JSON.stringify({ setup, game: { ...game, log: game.log.slice(-120) } }));
  } catch {
    clearGame();
  }
}
export function clearGame() {
  try {
    localStorage.removeItem(G);
    localStorage.removeItem(C);
  } catch {
    /* nothing saved */
  }
  cards = 0;
}
export function savedGame(): { setup: Setup; game: Game } | null {
  try {
    const g = localStorage.getItem(G),
      c = localStorage.getItem(C);
    if (!g || !c) return null;
    (JSON.parse(c) as RawCard[]).forEach(define);
    const v = JSON.parse(g);
    return v?.game?.players?.length && !v.game.over ? v : null;
  } catch {
    return null;
  }
}
