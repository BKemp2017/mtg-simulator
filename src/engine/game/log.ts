// Tells the story of the game: every line in the log panel comes through here.
import type { Game } from '../types.ts';

export function say(game: Game, playerId: number, text: string, card?: number, teach?: string) {
  if (game.quiet) return;
  game.log.push({ number: ++game.logCount, turn: game.turn, player: playerId, text, card, teach });
  if (game.log.length > 400) game.log.splice(0, 100);
}

export const listNames = (ns: string[]) => {
  const m = new Map<string, number>();
  for (const n of ns) m.set(n, (m.get(n) ?? 0) + 1);
  return [...m].map(([n, k]) => (k > 1 ? `${k}× ${n}` : n)).join(', ');
};
