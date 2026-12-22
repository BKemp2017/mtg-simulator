// Tells the story of the game: every line in the log panel comes through here.
import type { Game } from '../types.ts';

/** `teach` is a rules tip the coach can show next to this line. */
export function say(game: Game, playerId: number, text: string, card?: number, teach?: string) {
  if (game.quiet) return;
  game.log.push({ number: ++game.logCount, turn: game.turn, player: playerId, text, card, teach });
  if (game.log.length > 400) game.log.splice(0, 100);
}

/** "2× Goblin, Krenko, Mob Boss" */
export function listNames(names: string[]): string {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].map(([name, count]) => (count > 1 ? `${count}× ${name}` : name)).join(', ');
}
