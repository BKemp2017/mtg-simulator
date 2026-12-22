// Makes the next decision for a computer player.
import { answer, declareAttack, declareBlocks, endMainPhase, random, waiting } from '../game.ts';
import type { Game } from '../types.ts';
import { doAction, rankActions } from './actions.ts';
import { planAttack, planBlocks } from './combat.ts';
import { pickAnswer } from './prompts.ts';

/** Anything rated lower isn't worth the mana. */
const WORTH_DOING = 1.5;

/** Make the next decision for whoever is up. Returns false when nobody is waiting. */
export function autoAct(game: Game): boolean {
  const decision = waiting(game);
  if (!decision) return false;
  const { player, kind } = decision;
  if (kind === 'prompt') answer(game, pickAnswer(game, game.pending!));
  else if (game.skill === 'easy' && game.players[player].seat === 'ai') playLikeABeginner(game, player, kind);
  else if (kind === 'attack') declareAttack(game, planAttack(game, player));
  else if (kind === 'block') declareBlocks(game, player, planBlocks(game, player));
  else playBestAction(game, player);
  return true;
}

function playBestAction(game: Game, playerId: number) {
  for (const { action, score } of rankActions(game, playerId)) {
    if (action.type === 'pass' || score < WORTH_DOING) break;
    if (doAction(game, playerId, action).ok) return;
  }
  endMainPhase(game);
}

/** Often leaves mana unused, attacks timidly and forgets to block. */
function playLikeABeginner(game: Game, playerId: number, kind: 'main' | 'attack' | 'block') {
  const remembers = (chance: number) => random(game) < chance;
  if (kind === 'attack')
    return declareAttack(
      game,
      planAttack(game, playerId).filter(() => remembers(0.55)),
    );
  if (kind === 'block')
    return declareBlocks(
      game,
      playerId,
      planBlocks(game, playerId).filter(() => remembers(0.6)),
    );
  const actions = rankActions(game, playerId)
    .filter(({ action, score }) => action.type !== 'pass' && score >= WORTH_DOING)
    .map(({ action }) => action);
  const land = actions.find((action) => action.type === 'land');
  if (land && doAction(game, playerId, land).ok) return;
  if (actions.length && remembers(0.6)) {
    const anyAction = actions[Math.floor(random(game) * actions.length)];
    if (doAction(game, playerId, anyAction).ok) return;
  }
  endMainPhase(game);
}
