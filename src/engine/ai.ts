// One set of judgments for everyone: opponents use it to play, hints use it to explain,
// and the look-ahead uses it to play out the rest of the game.
export type { Action, Ranked } from './ai/actions.ts';
export { describe, doAction, rankActions } from './ai/actions.ts';
export { planAttack, planBlocks } from './ai/combat.ts';
export { autoAct } from './ai/play.ts';
export { pickAnswer } from './ai/prompts.ts';
export { evaluate } from './ai/values.ts';
