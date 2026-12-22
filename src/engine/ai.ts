// One set of judgments for everyone: opponents use it to play, hints use it to explain,
// and the look-ahead uses it to play out the rest of the game.
export { cardValue, boardPower, boardThreat, evaluate, effectWorth } from './ai/values.ts';
export { goodHand, pickAnswer } from './ai/prompts.ts';
export type { Action, Ranked } from './ai/actions.ts';
export { describe, doAction, rankActions, colorName } from './ai/actions.ts';
export type { AttackPlan, BlockPlan } from './ai/combat.ts';
export { planAttack, planBlocks } from './ai/combat.ts';
export { autoAct } from './ai/play.ts';
