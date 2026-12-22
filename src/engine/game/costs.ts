// Working out and paying costs: mana, tapping, sacrificing, discarding, life.
import { getDef } from '../cards.ts';
import { abilityColors, planMana } from '../mana.ts';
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
import { ask } from './prompts.ts';
import { asTargets } from './targets.ts';
import { fireTriggers } from './triggers.ts';
import { discard, move, putInGraveyard } from './zones.ts';

export function payMana(game: Game, playerId: number, cost: string[], x = 0, skip?: number): boolean {
  const plan = planMana(game, playerId, cost, x, skip);
  if (!plan) return false;
  const player = game.players[playerId];
  game.version++;
  for (const c of plan.pool) player.manaPool[c as 'C']--;
  player.life -= plan.life;
  const done = new Set<number>();
  for (const u of plan.units) {
    if (!done.has(u.src)) {
      done.add(u.src);
      tapForMana(game, u.src, u.ab);
      if (u.pain) player.life -= u.pain;
    }
  }
  for (const s of plan.spare) player.manaPool[s.color as 'C']++;
  return true;
}

function tapForMana(game: Game, id: number, ab: number) {
  const card = game.cards[id];
  const a = faceOf(card).script.mana[ab];
  if (a?.cost.tap) card.tapped = true;
  if (a?.cost.sacrificeSelf) {
    fireTriggers(game, 'sacrificed', { card, player: card.controller });
    fireTriggers(game, 'dies', { card, lastKnown: lastKnownOf(game, card) });
    move(game, id, 'graveyard');
  }
}

export function tapMana(game: Game, id: number, ab: number, color: string, paid?: number) {
  const card = game.cards[id];
  const a = faceOf(card).script.mana[ab];
  const player = game.players[card.controller];
  if (
    !a ||
    game.over ||
    (a.cost.tap && card.tapped) ||
    !manaAbilityUsable(game, card, a) ||
    (a.pain && player.life <= a.pain && a.cost.life)
  )
    return;
  if (a.cost.tap && isType(card, 'Creature') && card.summoningSick && !hasKeyword(game, card, 'haste'))
    return;
  if ((a.cost.sacrifice || a.cost.discard) && paid === undefined) {
    if (game.pending) return;
    const pool = a.cost.sacrifice
      ? player.battlefield.filter((i) => matches(game, game.cards[i], a.cost.sacrifice!, player.id, id))
      : player.hand;
    if (!pool.length) return;
    ask(game, {
      player: player.id,
      kind: 'cards',
      title: `${nameOf(game, id)}: ${a.cost.sacrifice ? 'sacrifice' : 'discard'} what?`,
      text: 'This pays for the mana.',
      options: asTargets(pool),
      min: 1,
      max: 1,
      intent: 'lose',
      source: id,
      op: 'manaCost',
      amount: ab,
      modes: [color],
      optional: true,
    });
    return;
  }
  if (a.cost.mana.length && !payMana(game, card.controller, a.cost.mana, 0, id)) return;
  if (paid !== undefined) {
    const other = game.cards[paid];
    if (a.cost.sacrifice) {
      fireTriggers(game, 'sacrificed', { card: other, player: player.id });
      putInGraveyard(game, [paid], 'is sacrificed');
    } else discard(game, player.id, paid);
  }
  tapForMana(game, id, ab);
  if (a.pain) player.life -= a.pain;
  game.version++;
  for (const u of a.units) {
    const cs = abilityColors(game, card.controller, u);
    const pick = cs.includes(color) ? color : cs[0];
    if (pick) player.manaPool[pick as 'C']++;
  }
}

export function canPayExtras(game: Game, playerId: number, cost: Cost, self: Card): boolean {
  const player = game.players[playerId];
  if (
    cost.tap &&
    (self.tapped || (isType(self, 'Creature') && self.summoningSick && !hasKeyword(game, self, 'haste')))
  )
    return false;
  if (cost.life && player.life <= cost.life) return false;
  if (cost.discard && cost.discard > 0 && player.hand.filter((i) => i !== self.id).length < cost.discard)
    return false;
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

export function payExtras(game: Game, playerId: number, cost: Cost, self: Card, item: StackItem) {
  if (cost.tap) self.tapped = true;
  if (cost.life) game.players[playerId].life -= cost.life;
  if (cost.loyalty !== undefined) self.counters.loyalty = (self.counters.loyalty ?? 0) + cost.loyalty;
  // Sacrifices and discards made as costs are asked for first, as extra steps before targets.
  const pre: Effect[] = [];
  if (cost.sacrifice)
    pre.push({
      op: 'sacrifice',
      amount: { kind: 'number', value: cost.sacrificeCount ?? 1 },
      who: 'you',
      filter: cost.sacrifice,
    });
  if (cost.discard && cost.discard > 0)
    pre.push({ op: 'discard', amount: { kind: 'number', value: cost.discard }, who: 'you' });
  if (pre.length) {
    item.effects.unshift(...pre);
    item.targets.unshift(...pre.map(() => null));
  }
  if (cost.sacrificeSelf) {
    fireTriggers(game, 'sacrificed', { card: self, player: playerId });
    putInGraveyard(game, [self.id], 'is sacrificed');
  }
  if (cost.discard === -1) {
    move(game, self.id, 'graveyard');
    fireTriggers(game, 'discards', { player: playerId, card: self });
  }
  game.version++;
}

export function manaCostOf(game: Game, playerId: number, card: Card, face = 0): string[] {
  const cardFace = getDef(card.def).faces[face];
  const cost = cardFace.cost.slice();
  let cut = 0;
  if (card.zone === 'command') cost.push(String(2 * (game.players[playerId].timesCast[card.id] ?? 0)));
  for (const { source, ability } of statics(game))
    if (
      ability.kind === 'reduce' &&
      source.controller === playerId &&
      matches(game, card, ability.filter, playerId, source.id, true)
    )
      cut += ability.amount;
  for (const ability of cardFace.script.statics)
    if (ability.kind === 'selfReduce') cut += ability.amount * amountOf(game, ability.per, playerId, card);
  if (cut)
    for (let i = 0; i < cost.length && cut; i++)
      if (/^\d+$/.test(cost[i])) {
        const k = Math.min(cut, +cost[i]);
        cost[i] = String(+cost[i] - k);
        cut -= k;
      }
  return cost;
}

export function crewFor(game: Game, card: Card, n: number): number[] | null {
  const cards = game.players[card.controller].battlefield
    .map((i) => game.cards[i])
    .filter((other) => other.id !== card.id && !other.tapped && isType(other, 'Creature'))
    .sort((a, b) => statsOf(game, a).power - statsOf(game, b).power);
  const one = cards.find((other) => statsOf(game, other).power >= n);
  if (one) return [one.id];
  const out: number[] = [];
  let s = 0;
  for (const other of cards) {
    out.push(other.id);
    s += statsOf(game, other).power;
    if (s >= n) return out;
  }
  return null;
}
