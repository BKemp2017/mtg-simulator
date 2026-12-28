// Carrying out what a spell or ability says, one effect at a time.
// To add a new kind of effect: describe it in types.ts, read it in ../parse, and list it here.
import { faceOf, lastKnownOf } from '../state.ts';
import type { Effect, Game, StackItem } from '../types.ts';
import * as cards from './effects/cards.ts';
import * as choices from './effects/choices.ts';
import * as exile from './effects/exile.ts';
import { insertEffects } from './effects/insert.ts';
import * as onPermanents from './effects/permanents.ts';
import * as special from './effects/special.ts';
import * as onPlayers from './effects/players.ts';
import type { EffectOf, EffectRun, Outcome } from './effects/run.ts';
import { chooseTargets, playersFor, targetSpecOf } from './targets.ts';

const nothing = () => {};

const HANDLERS: { [Op in Effect['op']]: (run: EffectRun, effect: EffectOf<Op>) => Outcome } = {
  draw: cards.draw,
  mill: cards.millCards,
  scry: cards.lookAtTop,
  surveil: cards.lookAtTop,
  discard: cards.discardCards,
  sacrifice: cards.sacrifice,
  search: cards.searchLibrary,
  fromHand: cards.putFromHand,
  returnFromGraveyard: cards.returnFromGraveyard,
  exileGraveyard: cards.exileGraveyard,
  counter: cards.counterSpell,

  damage: onPermanents.dealDamage,
  destroy: onPermanents.destroy,
  exile: onPermanents.exile,
  bounce: onPermanents.bounce,
  tuck: onPermanents.tuck,
  tap: onPermanents.tap,
  untap: onPermanents.untap,
  exert: onPermanents.exert,
  steal: onPermanents.gainControl,
  sacrificeIt: onPermanents.sacrificeIt,
  counters: onPermanents.addCounters,
  connive: cards.connive,
  pump: onPermanents.pump,
  token: onPermanents.makeTokens,
  fight: onPermanents.fight,
  attach: onPermanents.attach,
  crew: onPermanents.crew,
  proliferate: onPermanents.proliferate,

  gain: onPlayers.gain,
  lose: onPlayers.loseLife,
  playerCounter: onPlayers.addPlayerCounters,
  mana: onPlayers.addMana,
  extraLand: onPlayers.extraLand,
  extraCombat: onPlayers.extraCombat,
  extraTurn: onPlayers.extraTurn,
  win: onPlayers.winGame,

  may: choices.youMay,
  manual: choices.doByHand,
  modal: nothing, // modes are chosen when the spell is announced
  pick: nothing, // only chooses a target for a later effect
  copyToken: onPermanents.copyToken,
  forEachOpponent: choices.forEachOpponent,
  pay: choices.pay,
  exileTop: exile.exileTop,
  exileCause: exile.exileCause,
  exileUntilNonland: exile.exileUntilNonland,
  suspend: exile.suspend,
  tickSuspend: exile.tickSuspend,
  noBlocks: onPermanents.noBlocks,
  searchToExile: exile.searchToExile,
  mayPlay: exile.mayPlay,
  handAtEnd: exile.handAtEnd,
  restToHand: exile.restToHand,
  castNow: exile.castNow,
  returnSelf: exile.returnSelf,
  transform: exile.transform,
  returnTransformed: exile.returnTransformed,
  chooseType: choices.chooseType,
  flashForType: choices.flashForType,
  goad: onPermanents.goad,
  ifYouControl: choices.ifYouControl,
  watch: onPermanents.watch,
  shuffleAway: special.shuffleAway,
  loseUnlessDiscard: special.loseUnlessDiscard,
  cashIn: special.cashIn,
  drawUpTo: special.drawUpTo,
  becomeMonarch: special.becomeMonarch,
  levelUp: special.levelUp,
  attachToPlayer: special.attachToPlayer,
  helpersConnive: special.helpersConnive,
  noop: nothing,
};

/** Goldfish dummies and the horde have no hand or library to speak of. */
const NEEDS_A_REAL_PLAYER = ['draw', 'discard', 'search', 'scry', 'exileTop', 'searchToExile'];

/** Runs one effect. Returns false when it needs an answer from a player first. */
export function runEffect(game: Game, item: StackItem, index: number): boolean {
  const effect = item.effects[index];
  if (targetSpecOf(effect) && !item.targets[index] && !chooseTargets(game, item, index)) return false;
  const reply = item.answer;
  item.answer = null;
  const targets = item.targets[index];
  rememberTargets(game, item, index);

  // "Each opponent draws a card" becomes one effect per player, so each can make their own choices.
  if ('who' in effect && typeof effect.who !== 'object') {
    const players = playersFor(game, item, effect.who, index);
    const justMe = effect.who === 'you' && players.length === 1 && players[0] === item.controller;
    if (!justMe) {
      insertEffects(
        item,
        index,
        players.map((player) => ({ ...effect, who: { player } })),
      );
      if (players.length) return runEffect(game, item, index);
      item.step = index - 1;
      return true;
    }
  }

  const named = 'who' in effect && typeof effect.who === 'object' ? effect.who.player : item.controller;
  const player = game.players[named];
  const pretend = player.seat === 'dummy' || player.seat === 'horde';
  if ('who' in effect && (player.lost || (pretend && NEEDS_A_REAL_PLAYER.includes(effect.op)))) return true;

  game.version++;
  const source = game.cards[item.card];
  const run: EffectRun = { game, item, index, source, name: faceOf(source).name, player, targets, reply };
  const handler = HANDLERS[effect.op] as (run: EffectRun, effect: Effect) => Outcome;
  return handler(run, effect) !== 'waiting';
}

/** Later text can say "it" or "that creature", so keep track of what was chosen. */
function rememberTargets(game: Game, item: StackItem, index: number) {
  const targets = item.targets[index];
  if (!targets?.length) return;
  if (!item.firstTargets.length) item.firstTargets = targets;
  item.lastTargets = targets;
  if (targets[0].kind === 'card') item.lastKnown = lastKnownOf(game, game.cards[targets[0].id]);
}
