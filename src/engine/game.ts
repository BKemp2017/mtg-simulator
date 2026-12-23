// The rules engine's front door. Everything outside this folder imports from here.
export { say, listNames } from './game/log.ts';
export { random, shuffle, shuffleLibrary } from './game/random.ts';
export type { SeatSpec } from './game/setup.ts';
export { newGame } from './game/setup.ts';
export { cardToReveal, createCard, move, createToken, drawCards, mill, discard } from './game/zones.ts';
export { targetSpecOf, legalTargets, isHarmful, hasTargets } from './game/targets.ts';
export { answer } from './game/prompts.ts';
export { payMana, tapMana, manaCostOf } from './game/costs.ts';
export { typesToOffer } from './game/creatureTypes.ts';
export { usableElsewhere, wayToPlay } from './game/playFrom.ts';
export type { Verdict } from './game/legality.ts';
export {
  sorceryTime,
  hasTiming,
  isInstant,
  landsLeft,
  canPlayLand,
  canCast,
  abilitiesOf,
  canActivate,
  instantsReady,
} from './game/legality.ts';
export { playLand, cast, activate, endMainPhase } from './game/actions.ts';
export { declareAttack, declareBlocks } from './game/combat.ts';
export { damage, gainLife } from './game/damage.ts';
export { loseGame } from './game/stateChecks.ts';
export type { Waiting } from './game/turns.ts';
export { waiting } from './game/turns.ts';
export { pump } from './game/stack.ts';
export type { HandChange } from './game/byHand.ts';
export { changeByHand } from './game/byHand.ts';
