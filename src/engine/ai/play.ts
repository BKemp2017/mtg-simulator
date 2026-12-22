// Makes the next decision for a computer player.
import { answer, declareAttack, declareBlocks, endMainPhase, random, waiting } from '../game.ts';
import type { Game } from '../types.ts';
import { doAction, rankActions } from './actions.ts';
import { planAttack, planBlocks } from './combat.ts';
import { pickAnswer } from './prompts.ts';

/** Beginner play: often leaves mana unused, attacks timidly and forgets to block. */
function easyAct(game: Game, playerId: number, kind: 'main' | 'attack' | 'block'): boolean {
  if (kind === 'attack') {
    declareAttack(
      game,
      planAttack(game, playerId).filter(() => random(game) < 0.55),
    );
    return true;
  }
  if (kind === 'block') {
    declareBlocks(
      game,
      playerId,
      planBlocks(game, playerId).filter(() => random(game) < 0.6),
    );
    return true;
  }
  const r = rankActions(game, playerId).filter(
    (choice) => choice.action.type !== 'pass' && choice.score >= 1.5,
  );
  const land = r.find((choice) => choice.action.type === 'land');
  if (land && doAction(game, playerId, land.action).ok) return true;
  if (
    r.length &&
    random(game) < 0.6 &&
    doAction(game, playerId, r[Math.floor(random(game) * r.length)].action).ok
  )
    return true;
  endMainPhase(game);
  return true;
}

/** Make the next decision for whoever is up. Returns false when nobody is waiting. */
export function autoAct(game: Game): boolean {
  const w = waiting(game);
  if (!w) return false;
  if (game.skill === 'easy' && game.players[w.player].seat === 'ai' && w.kind !== 'prompt')
    return easyAct(game, w.player, w.kind);
  if (w.kind === 'prompt') {
    answer(game, pickAnswer(game, game.pending!));
    return true;
  }
  if (w.kind === 'attack') {
    declareAttack(game, planAttack(game, w.player));
    return true;
  }
  if (w.kind === 'block') {
    declareBlocks(game, w.player, planBlocks(game, w.player));
    return true;
  }
  for (const choice of rankActions(game, w.player)) {
    if (choice.action.type === 'pass' || choice.score < 1.5) break;
    if (doAction(game, w.player, choice.action).ok) return true;
  }
  endMainPhase(game);
  return true;
}
