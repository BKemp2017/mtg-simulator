// Seeded randomness, so a game can be replayed exactly.
import type { Game, Player } from '../types.ts';

export function random(game: Game): number {
  game.rng = (game.rng + 0x6d2b79f5) | 0;
  let t = Math.imul(game.rng ^ (game.rng >>> 15), 1 | game.rng);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function shuffle(game: Game, a: number[]) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random(game) * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
}

export function shuffleLibrary(game: Game, player: Player) {
  shuffle(game, player.library);
  player.shuffles++;
}
