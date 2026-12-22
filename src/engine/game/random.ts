// Seeded randomness, so a game can be replayed exactly.
import type { Game, Player } from '../types.ts';

/** A number from 0 up to 1. This is the mulberry32 generator. */
export function random(game: Game): number {
  game.rng = (game.rng + 0x6d2b79f5) | 0;
  let t = Math.imul(game.rng ^ (game.rng >>> 15), 1 | game.rng);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function shuffle(game: Game, ids: number[]) {
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(random(game) * (i + 1));
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
}

export function shuffleLibrary(game: Game, player: Player) {
  shuffle(game, player.library);
  player.shuffles++;
}
