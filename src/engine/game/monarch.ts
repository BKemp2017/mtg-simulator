// The monarch (rule 725): draws an extra card each turn, until somebody's creature gets through to them.
import type { Game } from '../types.ts';
import { say } from './log.ts';
import { drawCards } from './zones.ts';

export function crown(game: Game, playerId: number, card?: number) {
  const { seat, lost } = game.players[playerId];
  if (game.monarch === playerId || lost || seat === 'dummy' || seat === 'horde') return;
  game.monarch = playerId;
  game.version++;
  say(
    game,
    playerId,
    'becomes the monarch.',
    card,
    'The monarch draws a card at the end of each of their turns. If a creature deals combat damage to the monarch, its controller takes the crown.',
  );
}

export function monarchDraws(game: Game) {
  if (game.monarch !== game.active) return;
  say(game, game.active, 'draws for being the monarch.');
  drawCards(game, game.active, 1);
}

/** 725.4: when the monarch leaves the game, the crown goes to whoever's turn it is, or the next player. */
export function passCrown(game: Game, from: number) {
  if (game.monarch !== from) return;
  game.monarch = undefined;
  for (let i = 0; i < game.players.length && game.monarch === undefined; i++)
    crown(game, (game.active + i) % game.players.length);
}
