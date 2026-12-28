// Puts a number on cards, boards and effects. The scale is roughly "how much mana is this worth".
import { costValue } from '../cards.ts';
import { isHarmful } from '../game.ts';
import {
  amountOf,
  canAttack,
  countLands,
  countMatching,
  faceOf,
  isType,
  manaValueOf,
  matches,
  opponents,
  permanents,
  statsOf,
  sum,
} from '../state.ts';
import type { Card, Effect, Filter, Game, Static, Who } from '../types.ts';

export const KEYWORD_VALUE: Record<string, number> = {
  flying: 2,
  'first strike': 1,
  'double strike': 3,
  deathtouch: 2,
  lifelink: 1.5,
  vigilance: 0.7,
  haste: 0.8,
  trample: 1,
  menace: 1,
  hexproof: 1.2,
  indestructible: 3,
  reach: 0.4,
  defender: -2,
  infect: 2,
  wither: 0.5,
};

export function cardValue(game: Game, card: Card): number {
  const { script, loyalty } = faceOf(card);
  let value = 0;
  if (isType(card, 'Creature')) {
    const { power, toughness, keywords } = statsOf(game, card);
    value += power * 1.1 + toughness * 0.7;
    for (const keyword of keywords) {
      // Evasion and extra strikes are worth more on something big.
      const scales = keyword === 'flying' || keyword === 'double strike';
      value += (KEYWORD_VALUE[keyword] ?? 0) * (scales ? Math.max(1, power / 4) : 1);
    }
  } else value += manaValueOf(card) * 0.9;
  if (isType(card, 'Land')) value += 1.5;
  else if (script.mana.length) value += 2;
  value +=
    script.triggers.length * 1.4 +
    script.activated.length * 0.6 +
    script.statics.length * 0.9 +
    script.unread.length * 0.7;
  if (card.commander) value += 3;
  if (loyalty) value += (card.counters.loyalty ?? 0) * 0.7;
  return value;
}

export function boardThreat(game: Game, playerId: number): number {
  const { battlefield, life } = game.players[playerId];
  const cards = sum(battlefield, (id) =>
    isType(game.cards[id], 'Land') ? 0 : cardValue(game, game.cards[id]),
  );
  return cards + Math.max(0, life) * 0.12;
}

const WON = 120;

/** How good is this position for a player? Used to compare simulated futures. */
export function evaluate(game: Game, playerId: number): number {
  const player = game.players[playerId];
  if (player.lost) return -WON;
  if (game.over && game.winner === playerId) return WON;
  const mine =
    boardThreat(game, playerId) +
    player.hand.length * 1.6 +
    countLands(game, playerId) * 1.1 +
    Math.min(player.life, 40) * 0.35;
  const rivals = game.players.filter((rival) => rival.id !== playerId);
  const theirs = sum(rivals, (rival) => {
    if (rival.lost) return 0;
    if (rival.seat === 'dummy') return rival.life * 0.5;
    if (rival.seat === 'horde') return boardThreat(game, rival.id) + rival.library.length * 0.5;
    return boardThreat(game, rival.id) + rival.hand.length * 1.2 + rival.life * 0.4;
  });
  const beaten = rivals.filter((rival) => rival.lost).length;
  return mine - (theirs / rivals.length) * 0.9 + beaten * 15;
}

/** The value of the best opposing permanent that fits. */
export function bestOf(game: Game, me: number, fits: (card: Card) => boolean) {
  let best = 0;
  for (const card of permanents(game))
    if (card.controller !== me && fits(card)) best = Math.max(best, cardValue(game, card));
  return best;
}

/** For effects that hit everything: what they lose, minus what I lose. */
function sweepValue(game: Game, me: number, hits: (card: Card) => boolean) {
  let value = 0;
  for (const card of permanents(game))
    if (hits(card)) value += (card.controller === me ? -1.15 : 1) * cardValue(game, card);
  return value;
}

/** Good for me, bad for me, or even. */
const sideOf = (who: Who) => {
  if (who === 'you' || who === 'target') return 1;
  return who === 'each' ? 0 : -1;
};

/** How much of a card's value is gone once this happens to it. */
const REMOVAL_WORTH = { destroy: 1, exile: 1, tuck: 1, bounce: 0.45, tap: 0.2, steal: 1.8 };

export const totalWorth = (game: Game, effects: Effect[], me: number, sourceId: number, x = 0) =>
  sum(effects, (effect) => effectWorth(game, effect, me, sourceId, x));

export function effectWorth(game: Game, effect: Effect, me: number, sourceId: number, x = 0): number {
  const source = game.cards[sourceId];
  const item = { x } as never; // enough of a stack item for amounts that use X
  const amount =
    'amount' in effect && typeof effect.amount === 'object'
      ? amountOf(game, effect.amount, me, source, item)
      : 0;
  const rivals = opponents(game, me);
  switch (effect.op) {
    case 'draw':
      return sideOf(effect.who) * amount * 2.4;
    case 'gain':
      return sideOf(effect.who) * amount * 0.3;
    case 'lose':
      return -sideOf(effect.who) * amount * 0.35 * (effect.who === 'eachOpponent' ? rivals.length : 1);
    case 'discard': {
      if (effect.who === 'you') return -1.5 * amount;
      const withCards = rivals.filter((rival) => rival.hand.length).length;
      return 1.8 * amount * (effect.who === 'eachOpponent' ? withCards : 1);
    }
    case 'scry':
    case 'surveil':
      return 0.6 * amount;
    case 'mill':
      return 0.1;
    case 'playerCounter':
      return (effect.kind === 'poison' ? -sideOf(effect.who) * 2 : sideOf(effect.who)) * amount;
    case 'token': {
      if (effect.who !== 'you') return 0;
      const { power, toughness = 0, keywords } = effect.token;
      return amount * (power !== undefined ? power * 1.1 + toughness * 0.7 + keywords.length : 1.6);
    }
    case 'copyToken': {
      const { of } = effect;
      const mine = permanents(game).filter((card) => card.controller === me);
      const options =
        of.sel === 'target'
          ? mine.filter((card) => matches(game, card, of.spec.filter ?? {}, me, sourceId))
          : [of.sel === 'ref' && of.ref === 'attached' ? game.cards[source.attached ?? -1] : source];
      const best = Math.max(0, ...options.map((card) => (card ? cardValue(game, card) : 0)));
      return amount * best * (effect.atEnd ? 0.4 : 1);
    }
    case 'forEachOpponent':
      return totalWorth(game, effect.effects, me, sourceId, x) * rivals.length;
    case 'mayPlay':
      return effect.free ? 3.5 : 1.8;
    case 'castNow':
      return effect.free ? 5 : 2.5;
    case 'searchToExile':
      return 3.5;
    case 'restToHand':
      return 4;
    case 'ifYouControl':
      return countMatching(game, effect.filter, me, sourceId) >= effect.min
        ? totalWorth(game, effect.effects, me, sourceId, x)
        : 0;
    case 'exileUntilNonland':
    case 'tickSuspend':
      return 0;
    case 'suspend':
      return effect.self ? manaValueOf(source) * 0.8 : 3;
    case 'noBlocks':
      return 2;
    case 'goad':
      return 1.5 * rivals.length;
    case 'watch':
      return 1.5;
    case 'returnTransformed':
      return 5;
    case 'transform':
      return 2;
    case 'returnSelf': {
      if (effect.destination === 'hand') return 2.4;
      const { power = 0, toughness = 0 } = faceOf(source);
      return (power * 1.1 + toughness * 0.7 + manaValueOf(source) * 0.3) * (effect.unearth ? 0.6 : 1);
    }
    case 'handAtEnd': {
      // Paying life for cards is great until your hand is full or your life runs low.
      const { life, hand, exile } = game.players[me];
      const onTheWay = exile.filter((id) => game.cards[id].handAtEnd === me).length;
      return life > 15 && hand.length + onTheWay < 7 ? 2.4 : -10;
    }
    case 'pay':
      return -costValue(effect.mana);
    case 'search':
      return effect.destination === 'battlefield' ? 4 : 4.5;
    case 'returnFromGraveyard':
      return 4;
    case 'fromHand':
      return 6;
    case 'sacrifice':
      if (effect.who === 'eachOpponent') return 3 * rivals.length;
      return effect.who === 'you' ? -2.5 : 3;
    case 'damage':
      return damageWorth(game, effect, amount, me, sourceId);
    case 'destroy':
    case 'exile':
    case 'bounce':
    case 'steal':
    case 'tuck':
    case 'tap': {
      const share = REMOVAL_WORTH[effect.op];
      const { to } = effect;
      const borrows = effect.op === 'steal' && effect.untilEndOfTurn;
      const hits = (filter: Filter) => (card: Card) => matches(game, card, filter, me, sourceId);
      if (to.sel === 'all') return sweepValue(game, me, hits(to.filter)) * share;
      if (to.sel === 'target') return bestOf(game, me, hits(to.spec.filter ?? {})) * (borrows ? 0.5 : share);
      return 0;
    }
    case 'pump': {
      const { to } = effect;
      if (effect.negative?.[1] && to.sel === 'all') {
        const shrink = amountOf(game, effect.toughness, me, source, item);
        const dies = (card: Card) =>
          isType(card, 'Creature') &&
          matches(game, card, to.filter, me, sourceId) &&
          statsOf(game, card).toughness - card.damage <= shrink;
        return sweepValue(game, me, dies);
      }
      if (isHarmful(effect)) return to.sel === 'target' ? 2 : 3;
      const beforeCombat = game.phase === 'main1' && game.active === me;
      const attackers = permanents(game).filter((card) => card.controller === me && canAttack(game, card));
      if (!beforeCombat || !attackers.length) return 0;
      const power = amountOf(game, effect.power, me, source, item);
      return (effect.to.sel === 'all' ? attackers.length : 1) * (power * 0.7 + effect.keywords.length * 0.8);
    }
    case 'connive':
      return 2 * amount;
    case 'counters':
      return effect.kind === '+1/+1' ? amount * 1.6 : 0.5;
    case 'fight':
    case 'attach':
      return 3;
    case 'win':
      return 500;
    case 'extraTurn':
      return 12 * effect.count;
    case 'becomeMonarch':
      return 5;
    case 'shuffleAway':
      return effect.to.sel === 'target' ? bestOf(game, me, (card) => !isType(card, 'Land')) - 2 : 0;
    case 'loseUnlessDiscard':
      return 1.4 * rivals.length;
    case 'cashIn':
      return 2.5;
    case 'drawUpTo':
      return 5;
    case 'levelUp':
      return 3.2 * (effect.level - 1);
    case 'extraCombat':
      return 5;
    case 'extraLand':
      return 1.5;
    case 'mana':
      return 0;
    case 'may':
      return totalWorth(game, effect.effects, me, sourceId, x);
    case 'modal': {
      const worths = effect.modes.map((mode) => totalWorth(game, mode.effects, me, sourceId, x));
      const canChoose =
        !effect.random || (effect.random === 'unlessDiscarded' && !!game.players[me].discarded);
      return canChoose ? Math.max(...worths) : sum(worths, (worth) => worth) / worths.length;
    }
    case 'manual':
      return 1;
    default:
      return 0.3;
  }
}

function damageWorth(
  game: Game,
  { to }: Extract<Effect, { op: 'damage' }>,
  amount: number,
  me: number,
  sourceId: number,
): number {
  const rivals = opponents(game, me);
  const kills = (filter: Filter) => (card: Card) =>
    matches(game, card, filter, me, sourceId) &&
    isType(card, 'Creature') &&
    statsOf(game, card).toughness - card.damage <= amount;
  switch (to.sel) {
    case 'who':
      if (to.who === 'eachOpponent') return amount * 0.5 * rivals.length;
      return to.who === 'you' ? -amount * 0.3 : amount * 0.4;
    case 'all':
      return sweepValue(game, me, kills(to.filter));
    case 'target': {
      const { filter, players } = to.spec;
      const bestKill = filter ? bestOf(game, me, kills(filter)) : 0;
      const wins = rivals.some((rival) => rival.life <= amount && rival.seat !== 'horde');
      const toFace = players ? (wins ? 60 : amount * 0.45) : 0;
      return Math.max(bestKill, toFace);
    }
    default:
      return 0;
  }
}

/** Auras and effects you'd put on an opponent's creature, not your own. */
export const weakensCreature = (abilities: Static[]) =>
  abilities.some(
    (ability) =>
      ability.kind === 'anthem' && (ability.negative?.[1] || ability.keywords.includes('pacified')),
  );
