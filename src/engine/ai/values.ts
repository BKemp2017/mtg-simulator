// Puts a number on cards, boards and effects.
import { isHarmful } from '../game.ts';
import {
  amountOf,
  canAttack,
  faceOf,
  isType,
  manaValueOf,
  matches,
  opponents,
  permanents,
  statsOf,
} from '../state.ts';
import type { Card, Effect, Game, Static } from '../types.ts';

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
  const face = faceOf(card);
  let v = 0;
  const script = face.script;
  if (isType(card, 'Creature')) {
    const stats = statsOf(game, card);
    v += stats.power * 1.1 + stats.toughness * 0.7;
    for (const k of stats.keywords)
      v +=
        (KEYWORD_VALUE[k] ?? 0) *
        (k === 'flying' || k === 'double strike' ? Math.max(1, stats.power / 4) : 1);
  } else v += manaValueOf(card) * 0.9;
  if (isType(card, 'Land')) v += 1.5;
  if (script.mana.length && !isType(card, 'Land')) v += 2;
  v +=
    script.triggers.length * 1.4 +
    script.activated.length * 0.6 +
    script.statics.length * 0.9 +
    script.unread.length * 0.7;
  if (card.commander) v += 3;
  if (face.loyalty) v += (card.counters.loyalty ?? 0) * 0.7;
  return v;
}

export const boardPower = (game: Game, playerId: number) =>
  game.players[playerId].battlefield.reduce(
    (a, id) => a + (isType(game.cards[id], 'Creature') ? statsOf(game, game.cards[id]).power : 0),
    0,
  );

export function boardThreat(game: Game, playerId: number): number {
  return (
    game.players[playerId].battlefield.reduce(
      (a, id) => a + (isType(game.cards[id], 'Land') ? 0 : cardValue(game, game.cards[id])),
      0,
    ) +
    Math.max(0, game.players[playerId].life) * 0.12
  );
}

/** How good is this position for player p? Used to compare simulated futures. */
export function evaluate(game: Game, playerId: number): number {
  const player = game.players[playerId];
  if (player.lost) return -120;
  if (game.over && game.winner === playerId) return 120;
  const players = game.players.filter((rival) => rival.id !== playerId);
  const mine =
    boardThreat(game, playerId) +
    player.hand.length * 1.6 +
    game.players[playerId].battlefield.filter((id) => isType(game.cards[id], 'Land')).length * 1.1 +
    Math.min(player.life, 40) * 0.35;
  const theirs = players.map((rival) =>
    rival.lost
      ? 0
      : rival.seat === 'horde'
        ? boardThreat(game, rival.id) + rival.library.length * 0.5
        : rival.seat === 'dummy'
          ? rival.life * 0.5
          : boardThreat(game, rival.id) + rival.hand.length * 1.2 + rival.life * 0.4,
  );
  return (
    mine -
    (theirs.reduce((a, b) => a + b, 0) / players.length) * 0.9 +
    players.filter((rival) => rival.lost).length * 15
  );
}

export function bestOf(game: Game, me: number, f: (c: Card) => boolean) {
  let b = 0;
  for (const card of permanents(game))
    if (card.controller !== me && f(card)) b = Math.max(b, cardValue(game, card));
  return b;
}

export function effectWorth(game: Game, effect: Effect, me: number, sourceId: number, x = 0): number {
  const card = game.cards[sourceId];
  const item = { x } as never;
  const n =
    'amount' in effect && typeof effect.amount === 'object'
      ? amountOf(game, effect.amount, me, card, item)
      : 0;
  const side = (w: unknown) => (w === 'you' ? 1 : w === 'each' ? 0 : w === 'target' ? 1 : -1);
  switch (effect.op) {
    case 'draw':
      return side('who' in effect && effect.who) * n * 2.4;
    case 'gain':
      return side(effect.who) * n * 0.3;
    case 'lose':
      return -side(effect.who) * n * 0.35 * (effect.who === 'eachOpponent' ? opponents(game, me).length : 1);
    case 'discard':
      return effect.who === 'you'
        ? -1.5 * n
        : 1.8 *
            n *
            (effect.who === 'eachOpponent'
              ? opponents(game, me).filter((player) => player.hand.length).length
              : 1);
    case 'scry':
    case 'surveil':
      return 0.6 * n;
    case 'mill':
      return 0.1;
    case 'playerCounter':
      return (effect.kind === 'poison' ? -side(effect.who) * 2 : side(effect.who)) * n;
    case 'token':
      return effect.who === 'you'
        ? n *
            (effect.token.power !== undefined
              ? effect.token.power * 1.1 + (effect.token.toughness ?? 0) * 0.7 + effect.token.keywords.length
              : 1.6)
        : 0;
    case 'search':
      return effect.destination === 'battlefield' ? 4 : 4.5;
    case 'returnFromGraveyard':
      return 4;
    case 'fromHand':
      return 6;
    case 'sacrifice':
      return effect.who === 'eachOpponent' ? 3 * opponents(game, me).length : effect.who === 'you' ? -2.5 : 3;
    case 'damage': {
      if (effect.to.sel === 'who')
        return effect.to.who === 'eachOpponent'
          ? n * 0.5 * opponents(game, me).length
          : effect.to.who === 'you'
            ? -n * 0.3
            : n * 0.4;
      if (effect.to.sel === 'all') {
        const filter = effect.to.filter;
        let s = 0;
        for (const other of permanents(game))
          if (
            matches(game, other, filter, me, sourceId) &&
            isType(other, 'Creature') &&
            statsOf(game, other).toughness - other.damage <= n
          )
            s += (other.controller === me ? -1.15 : 1) * cardValue(game, other);
        return s;
      }
      if (effect.to.sel === 'target') {
        const filter = effect.to.spec.filter;
        const kill = filter
          ? bestOf(
              game,
              me,
              (other) =>
                matches(game, other, filter, me, sourceId) &&
                isType(other, 'Creature') &&
                statsOf(game, other).toughness - other.damage <= n,
            )
          : 0;
        const face = effect.to.spec.players
          ? opponents(game, me).some((player) => player.life <= n && player.seat !== 'horde')
            ? 60
            : n * 0.45
          : 0;
        return Math.max(kill, face);
      }
      return 0;
    }
    case 'destroy':
    case 'exile':
    case 'bounce':
    case 'steal':
    case 'tuck':
    case 'tap': {
      const m = effect.op === 'bounce' ? 0.45 : effect.op === 'tap' ? 0.2 : effect.op === 'steal' ? 1.8 : 1;
      if (effect.to.sel === 'all') {
        const filter = effect.to.filter;
        let s = 0;
        for (const other of permanents(game))
          if (matches(game, other, filter, me, sourceId))
            s += (other.controller === me ? -1.15 : 1) * cardValue(game, other);
        return s * m;
      }
      if (effect.to.sel === 'target') {
        const filter = effect.to.spec.filter ?? {};
        return bestOf(game, me, (other) => matches(game, other, filter, me, sourceId)) * m;
      }
      return 0;
    }
    case 'pump': {
      if (isHarmful(effect)) return effect.to.sel === 'target' ? 2 : 3;
      const now = game.phase === 'main1' && game.active === me;
      const mine = permanents(game).filter((other) => other.controller === me && canAttack(game, other));
      return now && mine.length
        ? (effect.to.sel === 'all' ? mine.length : 1) *
            (amountOf(game, effect.power, me, card, item) * 0.7 + effect.keywords.length * 0.8)
        : 0;
    }
    case 'counters':
      return effect.kind === '+1/+1' ? n * 1.6 : 0.5;
    case 'fight':
      return 3;
    case 'win':
      return 500;
    case 'extraTurn':
      return 12;
    case 'extraCombat':
      return 5;
    case 'extraLand':
      return 1.5;
    case 'mana':
      return 0;
    case 'attach':
      return 3;
    case 'may':
      return effect.effects.reduce((a, inner) => a + effectWorth(game, inner, me, sourceId, x), 0);
    case 'modal':
      return Math.max(
        ...effect.modes.map((m) =>
          m.effects.reduce((a, inner) => a + effectWorth(game, inner, me, sourceId, x), 0),
        ),
      );
    case 'manual':
      return 1;
    default:
      return 0.3;
  }
}

export const weakensCreature = (ss: Static[]) =>
  ss.some(
    (ability) =>
      ability.kind === 'anthem' && (ability.negative?.[1] || ability.keywords.includes('pacified')),
  );
