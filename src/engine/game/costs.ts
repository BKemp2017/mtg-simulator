// Working out and paying costs: mana, tapping, sacrificing, discarding, life.
import { getDef } from '../cards.ts';
import type { ManaUse, Plan } from '../mana.ts';
import { abilityColors, CONVOKE, planMana } from '../mana.ts';
import {
  amountOf,
  countMatching,
  faceOf,
  hasKeyword,
  isType,
  lastKnownOf,
  manaAbilityUsable,
  matches,
  nameOf,
  statics,
  statsOf,
} from '../state.ts';
import type { Card, Cost, Effect, Game, StackItem } from '../types.ts';
import { wayToPlay } from './playFrom.ts';
import { ask } from './prompts.ts';
import { asTargets } from './targets.ts';
import { fireOwnTriggers, fireTriggers, stackItem } from './triggers.ts';
import { countDiscard, discard, move, putInGraveyard } from './zones.ts';

/** Taps lands and spends mana. Returns null, and changes nothing, if the cost can't be paid. */
export function payMana(
  game: Game,
  playerId: number,
  cost: string[],
  x = 0,
  skip?: number,
  use?: ManaUse,
): Plan | null {
  const plan = planMana(game, playerId, cost, x, skip, use);
  if (!plan) return null;
  const player = game.players[playerId];
  game.version++;
  for (const color of plan.fromPool) player.manaPool[color as 'C']--;
  player.life -= plan.life;
  const tapped = new Set<number>();
  for (const { source, ability, pain } of plan.units) {
    if (tapped.has(source)) continue;
    tapped.add(source);
    if (ability === CONVOKE) {
      game.cards[source].tapped = true;
      continue;
    }
    if (use && use !== 'any' && 'cast' in use) noticeSpending(game, game.cards[source], ability, use.cast);
    tapForMana(game, source, ability);
    if (pain) player.life -= pain;
  }
  for (const { color } of plan.spare) player.manaPool[color as 'C']++;
  return plan;
}

/** "When that mana is spent to cast a creature spell…" */
function noticeSpending(game: Game, source: Card, abilityIndex: number, spell: Card) {
  const { whenSpent } = faceOf(source).script.mana[abilityIndex] ?? {};
  if (!whenSpent || !matches(game, spell, whenSpent.cast, source.controller, source.id)) return;
  game.triggers.push(stackItem(game, 'ability', source, whenSpent.effects, whenSpent.text));
}

function tapForMana(game: Game, id: number, abilityIndex: number) {
  const card = game.cards[id];
  const cost = faceOf(card).script.mana[abilityIndex]?.cost;
  if (cost?.tap) card.tapped = true;
  if (cost?.sacrificeSelf) {
    fireTriggers(game, 'sacrificed', { card, player: card.controller });
    fireTriggers(game, 'dies', { card, lastKnown: lastKnownOf(game, card) });
    move(game, id, 'graveyard');
  }
}

/** Creatures can't use {T} abilities on the turn they arrive (302.6). */
const canTap = (game: Game, card: Card) =>
  !card.tapped && !(isType(card, 'Creature') && card.summoningSick && !hasKeyword(game, card, 'haste'));

/**
 * The player taps something for mana. If it also needs a sacrifice or a discard, the game asks for
 * that first, then calls this again with the card that was given up.
 */
export function tapMana(game: Game, id: number, abilityIndex: number, color: string, givenUp?: number) {
  const card = game.cards[id];
  const player = game.players[card.controller];
  const ability = faceOf(card).script.mana[abilityIndex];
  if (!ability || game.over || !manaAbilityUsable(game, card, ability)) return;
  const { cost, pain } = ability;
  if (cost.tap && !canTap(game, card)) return;
  if (cost.life && pain && player.life <= pain) return;

  if ((cost.sacrifice || cost.discard) && givenUp === undefined) {
    if (game.pending) return;
    const choices = cost.sacrifice
      ? player.battlefield.filter((other) => matches(game, game.cards[other], cost.sacrifice!, player.id, id))
      : player.hand;
    if (!choices.length) return;
    ask(game, {
      player: player.id,
      kind: 'cards',
      title: `${nameOf(game, id)}: ${cost.sacrifice ? 'sacrifice' : 'discard'} what?`,
      text: 'This pays for the mana.',
      options: asTargets(choices),
      min: 1,
      max: 1,
      intent: 'lose',
      source: id,
      op: 'manaCost',
      amount: abilityIndex,
      modes: [color],
      optional: true,
    });
    return;
  }

  if (cost.mana.length && !payMana(game, card.controller, cost.mana, 0, id)) return;
  if (givenUp !== undefined) {
    if (cost.sacrifice) {
      fireTriggers(game, 'sacrificed', { card: game.cards[givenUp], player: player.id });
      putInGraveyard(game, [givenUp], 'is sacrificed');
    } else discard(game, player.id, givenUp);
  }
  tapForMana(game, id, abilityIndex);
  if (pain) player.life -= pain;
  game.version++;
  for (const unit of ability.units) {
    const colors = abilityColors(game, card.controller, unit);
    const made = colors.includes(color) ? color : colors[0];
    if (made) player.manaPool[made as 'C']++;
  }
}

const lifeIn = (cost: Cost, x: number) => (cost.life === 'X' ? x : (cost.life ?? 0));

/** Can everything except the mana be paid? */
export function canPayExtras(game: Game, playerId: number, cost: Cost, self: Card, x = 0): boolean {
  const player = game.players[playerId];
  if (cost.tap && !canTap(game, self)) return false;
  if (cost.life && player.life <= lifeIn(cost, x)) return false;
  const { discard: count = 0, discardFilter } = cost;
  const canDiscard = (id: number) =>
    id !== self.id && (!discardFilter || matches(game, game.cards[id], discardFilter, playerId));
  if (count > 0 && player.hand.filter(canDiscard).length < count) return false;
  if (
    cost.sacrifice &&
    countMatching(game, { ...cost.sacrifice, controller: 'you' }, playerId, self.id) <
      (cost.sacrificeCount ?? 1)
  )
    return false;
  if (cost.loyalty !== undefined && cost.loyalty < 0 && (self.counters.loyalty ?? 0) < -cost.loyalty)
    return false;
  return true;
}

/** Pays everything except the mana. */
export function payExtras(game: Game, playerId: number, cost: Cost, self: Card, item: StackItem) {
  if (cost.tap) self.tapped = true;
  if (cost.life) game.players[playerId].life -= lifeIn(cost, item.x);
  if (cost.loyalty !== undefined) self.counters.loyalty = (self.counters.loyalty ?? 0) + cost.loyalty;
  // Sacrifices and discards made as costs are asked for first, as extra steps before targets.
  const steps: Effect[] = [];
  if (cost.sacrifice)
    steps.push({
      op: 'sacrifice',
      amount: { kind: 'number', value: cost.sacrificeCount ?? 1 },
      who: 'you',
      filter: cost.sacrifice,
    });
  if (cost.discard && cost.discard > 0)
    steps.push({
      op: 'discard',
      amount: { kind: 'number', value: cost.discard },
      who: 'you',
      filter: cost.discardFilter,
    });
  if (steps.length) {
    item.effects.unshift(...steps);
    item.targets.unshift(...steps.map(() => null));
  }
  if (cost.sacrificeSelf) {
    fireTriggers(game, 'sacrificed', { card: self, player: playerId });
    putInGraveyard(game, [self.id], 'is sacrificed');
  }
  if (cost.discard === -1) {
    move(game, self.id, 'graveyard');
    self.discardedOn = game.turn;
    countDiscard(game, playerId);
    fireOwnTriggers(game, 'cycled', self, { player: playerId, card: self });
    fireTriggers(game, 'discards', { player: playerId, card: self });
  }
  game.version++;
}

/** What it costs right now, with commander tax and discounts. */
export function manaCostOf(game: Game, playerId: number, card: Card, face = 0, overload = false): string[] {
  const cardFace = getDef(card.def).faces[face];
  const way = wayToPlay(game, playerId, card, face);
  const price = overload ? cardFace.script.overload?.cost : way?.cost;
  let cost = (price ?? cardFace.cost).slice();
  let discount = 0;
  if (card.zone === 'command') cost.push(String(2 * (game.players[playerId].timesCast[card.id] ?? 0)));
  for (const { source, ability } of statics(game))
    if (
      ability.kind === 'reduce' &&
      source.controller === playerId &&
      (!ability.from || ability.from === card.zone) &&
      matches(game, card, ability.filter, playerId, source.id, true)
    )
      discount += ability.amount;
  for (const ability of cardFace.script.statics)
    if (ability.kind === 'selfReduce')
      discount += ability.amount * amountOf(game, ability.per, playerId, card);
  // Discounts only lower the generic part of a cost, never the colored part.
  for (let i = 0; i < cost.length && discount; i++) {
    if (!/^\d+$/.test(cost[i])) continue;
    const saved = Math.min(discount, +cost[i]);
    cost[i] = String(+cost[i] - saved);
    discount -= saved;
  }
  if (way?.anyMana) cost = cost.map((symbol) => (/^(?:\d+|X)$/.test(symbol) ? symbol : '1'));
  return cost;
}

/** Creatures to tap for "Crew N", using as few as possible. Null if there isn't enough power. */
export function crewFor(game: Game, vehicle: Card, needed: number): number[] | null {
  const power = (card: Card) => statsOf(game, card).power;
  const available = game.players[vehicle.controller].battlefield
    .map((id) => game.cards[id])
    .filter((card) => card.id !== vehicle.id && !card.tapped && isType(card, 'Creature'))
    .sort((a, b) => power(a) - power(b));
  const enoughAlone = available.find((card) => power(card) >= needed);
  if (enoughAlone) return [enoughAlone.id];
  const crew: number[] = [];
  let total = 0;
  for (const card of available) {
    crew.push(card.id);
    total += power(card);
    if (total >= needed) return crew;
  }
  return null;
}
